/* global document */
import { createHash } from 'node:crypto';

const portal = 'https://vtop.vit.ac.in/';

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

const table = '#dataTable1';
const wrapper = '#dataTable1_wrapper';

export function eventsMenu(page) {
  return page.locator('.hmenuItem').filter({ hasText: /^\s*Events\s*$/ });
}

export function readVtopEventPage() {
  const listing = document.querySelector('#dataTable1');
  if (!listing?.tHead || !listing.tBodies.length) throw new Error('Event listing unavailable');
  const headers = [...listing.tHead.rows[0].cells].map((cell) => cell.innerText.trim());
  const columns = ['Association', 'Event Title', 'Description', 'Event Date', 'Event Time', 'Registration Date', 'Venue'];
  if (columns.some((name) => !headers.includes(name))) throw new Error('VTOP event listing columns changed');

  const rows = [...listing.tBodies[0].rows];
  if (rows.length === 1 && rows[0].cells.length === 1 && /no (data|events|matching records)/i.test(rows[0].cells[0].innerText)) {
    return [];
  }
  if (!rows.length || rows.some((row) => row.cells.length !== headers.length)) throw new Error('Unexpected VTOP event rows');

  return rows.map((row) => {
    const cell = (column) => row.cells[headers.indexOf(column)];
    const text = (column) => cell(column).innerText.replace(/\s+/g, ' ').trim() || null;
    const title = text('Event Title');
    if (!title) throw new Error('VTOP event is missing a title');
    const target = cell('Description').querySelector('button[data-toggle="modal"]')?.getAttribute('data-target');
    return {
      id: target?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1] ?? null,
      title,
      organizer: text('Association'),
      venue: text('Venue'),
      eventDate: text('Event Date'),
      eventTime: text('Event Time'),
      registrationDate: text('Registration Date'),
    };
  });
}

export async function openEventListing(page) {
  if (new URL(page.url()).origin !== new URL(portal).origin) throw new Error('Open the official VTOP portal first');
  const menu = eventsMenu(page);
  await menu.waitFor({ state: 'visible' });
  if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();

  const previousTable = await page.$(table);
  try {
    await page.locator('#MG0004 a').filter({ hasText: /^\s*Event Registration\s*$/ }).press('Enter');
    await page.waitForFunction((previous) => {
      const current = document.querySelector('#dataTable1');
      return current && current !== previous && current.getClientRects().length > 0;
    }, previousTable);
  } finally {
    await previousTable?.dispose();
  }
}

export async function captureVtopEvents(page) {
  const pageSize = page.locator('select[name="dataTable1_length"]');
  await pageSize.selectOption('100');
  const current = page.locator(`${wrapper} [aria-current="page"]`);
  const next = page.locator(`${wrapper} .page-link`).filter({ hasText: /^\s*Next\s*$/ });
  const events = new Map();

  for (let index = 0; index < 20; index += 1) {
    for (const event of await page.evaluate(readVtopEventPage)) {
      const key = event.id ?? createHash('sha256').update(JSON.stringify([
        event.title, event.organizer, event.venue, event.eventDate, event.eventTime,
      ])).digest('hex');
      events.set(key, { ...event, id: key });
    }
    if (events.size > 1000) throw new Error('Too many VTOP events to validate the snapshot');
    if (await next.getAttribute('aria-disabled') === 'true') {
      return { source: 'VTOP', version: 1, capturedAt: new Date().toISOString(), events: [...events.values()] };
    }
    const previous = await current.innerText();
    await next.press('Enter');
    await page.waitForFunction((value) => {
      const active = document.querySelector('#dataTable1_wrapper [aria-current="page"]');
      return active && active.textContent.trim() !== value;
    }, previous.trim());
  }
  throw new Error('Too many pages to verify the full event snapshot');
}

