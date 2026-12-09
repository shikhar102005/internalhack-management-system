/* global document */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { restoreVtopCookies, saveVtopCookies } from './vtop-cookies.mjs';
import {
  connectedTimetables, isTimetableKey, newTimetableKey, readTimetableState, timetableDirectory, timetableOwner, timetableRoot, writeTimetableState,
} from './vtop-timetable-state.mjs';

const portal = 'https://vtop.vit.ac.in/';
const dashboard = new URL('/vtop/content', portal).href;

export function readVtopTimetablePage() {
  const grid = document.getElementById('timeTableStyle');
  const semester = document.querySelector('#semesterSubId')?.selectedOptions[0]?.textContent.trim();
  if (!grid || !semester || grid.rows.length < 6 || grid.rows.length % 2) throw new Error('Unexpected VTOP timetable grid');

  const text = (cell) => cell?.innerText.trim() ?? '';
  const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const code = '[A-Z]{3,8}\\d{3,5}[A-Z]?';
  const course = new RegExp(`^(${code})\\s*-\\s*(.+)$`, 'i');
  const assignment = new RegExp(`^([A-Z0-9]+)-(${code})-([A-Z]+)-(.+)-([A-Z0-9]+)$`, 'i');
  const assignedCode = new RegExp(`\\b${code}\\b`, 'i');
  const catalog = document.querySelector('#studentDetailsList table');
  const courseIndex = catalog ? [...catalog.rows[0].cells].findIndex((cell) => text(cell) === 'Course') : -1;
  const titles = new Map();
  if (courseIndex >= 0) {
    for (const row of [...catalog.rows].slice(1)) {
      const match = text(row.cells[courseIndex]).split('\n')[0].match(course);
      if (match) titles.set(match[1].toUpperCase(), match[2].trim());
    }
  }

  function readTimes(startRow, endRow, type) {
    const start = [...grid.rows[startRow].cells].map(text);
    const end = [...grid.rows[endRow].cells].map(text);
    if (start[0] !== type || start[1] !== 'Start' || end[0] !== 'End') throw new Error('Unexpected VTOP timetable time bands');
    return { starts: start.slice(2), ends: end.slice(1) };
  }

  const theory = readTimes(0, 1, 'THEORY');
  const lab = readTimes(2, 3, 'LAB');
  const slots = new Map();
  for (let index = 4; index < grid.rows.length; index += 2) {
    const theoryRow = grid.rows[index];
    const labRow = grid.rows[index + 1];
    const dayOfWeek = days.indexOf(text(theoryRow.cells[0]).toUpperCase()) + 1;
    if (!dayOfWeek || text(theoryRow.cells[1]) !== 'THEORY' || text(labRow.cells[0]) !== 'LAB') {
      throw new Error('Unexpected VTOP timetable day');
    }

    for (const [row, offset, band] of [[theoryRow, 2, theory], [labRow, 1, lab]]) {
      for (const [column, cell] of [...row.cells].slice(offset).entries()) {
        for (const label of text(cell).split('\n').map((value) => value.trim()).filter(Boolean)) {
          const match = label.match(assignment);
          if (!match) {
            if (assignedCode.test(label)) throw new Error('Unexpected VTOP timetable class');
            continue;
          }
          const startTime = band.starts[column];
          const endTime = band.ends[column];
          if (!time.test(startTime) || !time.test(endTime) || startTime >= endTime) throw new Error('Invalid assigned timetable time');
          const courseCode = match[2].toUpperCase();
          const slotCode = match[1];
          const roomCode = match[4].trim();
          const classType = match[3].toUpperCase();
          const key = JSON.stringify([dayOfWeek, startTime, endTime, courseCode, slotCode, roomCode, classType]);
          slots.set(key, { courseCode, courseTitle: titles.get(courseCode) ?? courseCode, slotCode, dayOfWeek, startTime, endTime, roomCode, classType });
        }
      }
    }
  }
  return { source: 'VTOP', version: 1, semester, capturedAt: new Date().toISOString(), slots: [...slots.values()]
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)) };
}

export async function captureVtopTimetable(page) {
  if (new URL(page.url()).origin !== new URL(portal).origin) throw new Error('Unexpected VTOP origin');
  const menu = page.locator('.hmenuItem').filter({ hasText: /^\s*Academics\s*$/ });
  if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
  await page.locator('#MG0001 a').filter({ hasText: /^\s*Time Table\s*$/ }).press('Enter');
  const semester = page.locator('#semesterSubId');
  await semester.waitFor({ state: 'visible' });
  const latest = await semester.evaluate((select) => [...select.options].find((option) =>
    !option.disabled && option.value.trim() && !/choose|select/i.test(option.textContent))?.value);
  if (!latest) throw new Error('No VTOP semester is available');
  await semester.selectOption(latest);
  await page.locator('#timeTableStyle').waitFor({ state: 'visible' });
  return page.evaluate(readVtopTimetablePage);
}

async function vtopStudent(page) {
  if (!page.url().startsWith(portal) || page.isClosed()) return null;
  const label = await page.locator('#navbarDropdown').textContent({ timeout: 500 }).catch(() => null);
  const registration = label?.match(/\b(\d{2}[A-Z]{2,5}\d{3,7})\s*\(STUDENT\)/i)?.[1]?.toUpperCase();
  return registration ? { page, registration } : null;
}

export async function waitForVtopStudent(context, timeout = 15 * 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && context.pages().length) {
    const students = await Promise.all(context.pages().map(vtopStudent));
    const found = students.find(Boolean);
    if (found) return found;
    await pause(500);
  }
  return null;
}

async function sync(directory, interactive, expectedOwner) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const context = await chromium.launchPersistentContext(join(directory, 'chrome-profile'), {
    channel: 'chrome', headless: !interactive, viewport: { width: 1280, height: 800 }, acceptDownloads: false, timeout: 30_000,
  });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    page.setDefaultTimeout(10_000);
    await restoreVtopCookies(context, directory).catch(() => {});
    await page.goto(dashboard, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    let signedIn = await vtopStudent(page);
    if (interactive && !signedIn) {
      await page.goto(portal, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      const studentLogin = page.getByRole('link', { name: /^\s*(?:\.\.\.\s*)?Student\b/i }).filter({
        has: page.getByRole('button'),
      });
      if (await studentLogin.count() === 1) await studentLogin.click({ timeout: 3000 }).catch(() => {});
      console.info('Sign in as the student whose timetable you want to display.');
      signedIn = await waitForVtopStudent(context);
    }
    const previous = await readTimetableState(directory);
    if (!signedIn) {
      if (previous) await writeTimetableState(directory, { ...previous, state: 'needs-sign-in' });
      throw new Error('VTOP student sign-in is required');
    }
    const owner = timetableOwner(directory, signedIn.registration);
    if ((previous?.owner && owner !== previous.owner) || (expectedOwner && owner !== expectedOwner) ||
      (previous?.linkedOwner && timetableOwner(previous.linkedOwner.source, signedIn.registration) !== previous.linkedOwner.fingerprint)) {
      await writeTimetableState(directory, { ...previous, state: 'needs-sign-in' });
      throw new Error('This browser signed in as a different VTOP student');
    }
    const snapshot = await captureVtopTimetable(signedIn.page);
    await saveVtopCookies(context, dashboard, directory).catch(() => console.warn('The session could not be saved for later refreshes.'));
    await writeTimetableState(directory, { owner, connected: true, state: 'ready', snapshot });
    return snapshot.slots.length;
  } finally {
    await context.close();
  }
}

async function run() {
  const [mode, suppliedKey] = process.argv.slice(2);
  if (mode === '--account') {
    if (!isTimetableKey(suppliedKey)) throw new Error('Invalid account profile');
    const count = await sync(join(timetableRoot, suppliedKey), true, process.env.VITSY_TIMETABLE_EXPECTED_OWNER);
    console.info(`Updated ${count} class slots in Academics → Timetable.`);
    return;
  }
  if (mode === '--scheduled') {
    for (const directory of await connectedTimetables()) {
      const record = await readTimetableState(directory);
      if (!record?.connected || !record.owner || record.state === 'needs-sign-in') continue;
      try {
        await sync(directory, false);
      } catch {
        const latest = await readTimetableState(directory);
        if (latest?.state === 'ready') await writeTimetableState(directory, { ...latest, state: 'unavailable' });
        process.exitCode = 1;
      }
    }
    return;
  }
  const key = mode === '--reconnect' ? suppliedKey : newTimetableKey();
  if (!isTimetableKey(key)) throw new Error('A private timetable key is required to reconnect');
  const count = await sync(timetableDirectory(key), true);
  console.info(`Fetched ${count} class slots. Open your private timetable on this machine:\n` +
    `http://localhost:5173/dashboard/academics?view=timetable#vtopTimetable=${key}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => {
    console.error('VTOP timetable capture failed. Use the correct student account and check that the current semester is available.');
    process.exitCode = 1;
  });
}
