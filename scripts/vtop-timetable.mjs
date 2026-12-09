import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { captureVtopTimetable } from '../src/modules/integration/vtop-portal-pages.mjs';
export { captureVtopTimetable, readVtopTimetablePage } from '../src/modules/integration/vtop-portal-pages.mjs';
import { restoreVtopCookies, saveVtopCookies } from './vtop-cookies.mjs';
import {
  connectedTimetables, isTimetableKey, newTimetableKey, readTimetableState, timetableDirectory, timetableOwner, timetableRoot, writeTimetableState,
} from './vtop-timetable-state.mjs';

const portal = 'https://vtop.vit.ac.in/';
const dashboard = new URL('/vtop/content', portal).href;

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
