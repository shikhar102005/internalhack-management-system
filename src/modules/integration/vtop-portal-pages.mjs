/* global document */
import { createHash } from 'node:crypto';

const portal = 'https://vtop.vit.ac.in/';

export function readVtopTimetablePage() {
  const grid = document.getElementById('timeTableStyle');
  const semesterSelect = /** @type {HTMLSelectElement | null} */ (document.querySelector('#semesterSubId'));
  const selectedSemester = semesterSelect?.selectedOptions[0];
  const semester = selectedSemester?.textContent.trim();
  const semesterId = selectedSemester?.value?.trim() || undefined;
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
  return { source: 'VTOP', version: 1, semester, ...(semesterId ? { semesterId } : {}), capturedAt: new Date().toISOString(), slots: [...slots.values()]
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)) };
}

/**
 * Checks the active `#semesterSubId` option first and skips selecting/parsing the full
 * timetable table when the student already has a synced snapshot for that semester.
 * @param {import('playwright-core').Page} page
 * @param {{ semester?: string; semesterId?: string; slots?: unknown[] } | null} [cachedTimetable]
 */
export async function captureVtopTimetable(page, cachedTimetable = null) {
  if (new URL(page.url()).origin !== new URL(portal).origin) throw new Error('Unexpected VTOP origin');
  const menu = page.locator('.hmenuItem').filter({ hasText: /^\s*Academics\s*$/ });
  if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
  await page.locator('#MG0001 a').filter({ hasText: /^\s*Time Table\s*$/ }).press('Enter');
  const semester = page.locator('#semesterSubId');
  await semester.waitFor({ state: 'visible' });
  const latest = await semester.evaluate((select) => {
    const el = /** @type {HTMLSelectElement} */ (select);
    const option = [...el.options].find((entry) =>
      !entry.disabled && entry.value.trim() && !/choose|select/i.test(entry.textContent));
    return option ? { value: option.value.trim(), label: option.textContent.trim() } : null;
  });
  if (!latest) throw new Error('No VTOP semester is available');

  const norm = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
  const sameSemester = Boolean(
    cachedTimetable &&
    Array.isArray(cachedTimetable.slots) &&
    cachedTimetable.slots.length > 0 &&
    ((typeof cachedTimetable.semesterId === 'string' && cachedTimetable.semesterId.trim() === latest.value) ||
      (!cachedTimetable.semesterId && norm(cachedTimetable.semester) === norm(latest.label)))
  );
  if (sameSemester) {
    return {
      snapshot: cachedTimetable?.semesterId ? cachedTimetable : { ...cachedTimetable, semesterId: latest.value },
      skipped: true,
    };
  }

  await semester.selectOption(latest.value);
  await page.locator('#timeTableStyle').waitFor({ state: 'visible' });
  return { snapshot: await page.evaluate(readVtopTimetablePage), skipped: false };
}

const table = '#dataTable1';
const wrapper = '#dataTable1_wrapper';

export function eventsMenu(page) {
  return page.locator('.hmenuItem').filter({ hasText: /^\s*Events\s*$/ });
}

export function readVtopEventPage(registeredTable = false) {
  const listing = document.querySelector(registeredTable ? '#dataTable2' : '#dataTable1');
  if (registeredTable && !listing) return [];
  if (!listing?.tHead || !listing.tBodies.length) throw new Error('Event listing unavailable');
  const headers = [...listing.tHead.rows[0].cells].map((cell) => cell.innerText.trim());
  const columns = ['Association', 'Event Title', 'Description', 'Event Date', 'Event Time', 'Registration Date', 'Venue'];
  if (columns.some((name) => !headers.includes(name))) throw new Error('VTOP event listing columns changed');

  const rows = [...listing.tBodies[0].rows];
  if (rows.length === 1 && rows[0].cells.length === 1 && /no (data|events|matching records)/i.test(rows[0].cells[0].innerText)) {
    return [];
  }
  if (!rows.length || rows.some((row) => row.cells.length !== headers.length)) throw new Error('Unexpected VTOP event rows');

  return rows.flatMap((row) => {
    const cell = (column) => row.cells[headers.indexOf(column)];
    const text = (column) => cell(column).innerText.replace(/\s+/g, ' ').trim() || null;
    const title = text('Event Title');
    if (!title) throw new Error('VTOP event is missing a title');
    const actionColIndex = headers.findIndex((name) => /^(action|status|register|registration status)$/i.test(name));
    const actionText = actionColIndex >= 0
      ? row.cells[actionColIndex]?.innerText.replace(/\s+/g, ' ').trim() ?? ''
      : '';
    if (/\b(?:limit\s*exceeded|closed)\b/i.test(actionText)) {
      return [];
    }
    const target = cell('Description').querySelector('button[data-toggle="modal"],button[data-bs-toggle="modal"]');
    const id = (target?.getAttribute('data-target') ?? target?.getAttribute('data-bs-target'))?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1] ?? null;
    const registeredButton = [...row.querySelectorAll('button, a, span')].some((el) =>
      /^\s*(?:already\s*)?registered\s*$/i.test(el.textContent?.trim() ?? ''));
    return [{
      id,
      title,
      organizer: text('Association'),
      venue: text('Venue'),
      eventDate: text('Event Date'),
      eventTime: text('Event Time'),
      registrationDate: text('Registration Date'),
      registered: registeredButton || /^(?:already\s*)?registered$/i.test(actionText),
    }];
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
  const eventKey = (event) => event.id ?? createHash('sha256').update(JSON.stringify([
    event.title, event.organizer, event.venue, event.eventDate, event.eventTime,
  ])).digest('hex');

  for (let index = 0; index < 20; index += 1) {
    for (const event of await page.evaluate(readVtopEventPage)) {
      const key = eventKey(event);
      events.set(key, { ...event, id: key });
    }
    if (events.size > 1000) throw new Error('Too many VTOP events to validate the snapshot');
    if (await next.getAttribute('aria-disabled') === 'true') {
      const registeredSize = page.locator('select[name="dataTable2_length"]');
      if (await registeredSize.count()) await registeredSize.selectOption('100', { timeout: 1500 }).catch(() => undefined);
      const now = Date.now();
      for (const event of await page.evaluate(readVtopEventPage, true)) {
        const date = event.eventDate?.match(/\d{1,2}-[A-Za-z]{3}-\d{4}/g)?.at(-1);
        if (!event.registered || !date || !(Date.parse(`${date} 23:59:59 GMT+0530`) >= now)) continue;
        const key = eventKey(event);
        events.set(key, { ...event, id: key });
      }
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

function readVtopRegistrationRow({ selector, eventId, title }) {
  const listing = document.querySelector(selector);
  if (!listing?.tHead || !listing.tBodies.length) return null;
  const headers = [...listing.tHead.rows[0].cells].map((cell) => cell.innerText.trim());
  const titleIndex = headers.indexOf('Event Title');
  const descriptionIndex = headers.indexOf('Description');
  const actionIndex = headers.findIndex((header) => /^(?:register|status|action|registration status)$/i.test(header));
  if (titleIndex < 0 || actionIndex < 0) return null;

  const normalize = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
  const rows = [...listing.tBodies[0].rows].flatMap((row, rowIndex) => {
    const name = normalize(row.cells[titleIndex]?.innerText ?? '');
    const description = row.cells[descriptionIndex]?.querySelector('[data-target], [data-bs-target]');
    const rowId = (description?.getAttribute('data-target') ?? description?.getAttribute('data-bs-target'))?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1];
    const matches = eventId && rowId ? eventId === rowId : name === title;
    if (!matches || row.cells.length !== headers.length) return [];
    return [{ rowIndex, actionIndex, status: normalize(row.cells[actionIndex].innerText) }];
  });
  return rows.length === 1 ? rows[0] : null;
}

/**
 * Submit the event through its official VTOP button and verify the exact registration row.
 * @param {import('playwright-core').Page} page
 * @param {{ eventId?: string; title: string }} target
 */
export async function registerVtopEventOnPage(page, target) {
  await openEventListing(page);
  const eventId = target.eventId && /^[A-Z]{2,8}\d{6,20}$/.test(target.eventId) ? target.eventId : null;
  const title = target.title.replace(/\s+/g, ' ').trim().toLowerCase();
  const registeredTable = '#dataTable2';
  const registeredSearch = page.locator('#dataTable2_wrapper input[type="search"]');
  const readRow = (selector) => page.evaluate(readVtopRegistrationRow, { selector, eventId, title });
  const isRegistered = (row) => /^(?:already )?registered(?: successfully)?$/.test(row?.status ?? '');

  const findRegistered = async () => {
    if (!await page.locator(registeredTable).count()) return false;
    if (isRegistered(await readRow(registeredTable))) return true;
    if (await registeredSearch.count()) {
      await registeredSearch.fill(target.title.trim(), { timeout: 1500 });
      return isRegistered(await readRow(registeredTable));
    }
    return false;
  };

  if (await findRegistered()) {
    return { registered: true, alreadyRegistered: true, message: 'Already registered on VTOP for this event.' };
  }

  const pageSize = page.locator('select[name="dataTable1_length"]');
  if (await pageSize.count()) await pageSize.selectOption('100', { timeout: 1500 }).catch(() => undefined);
  const next = page.locator(wrapper + ' .page-link').filter({ hasText: /^\s*Next\s*$/ });
  const current = page.locator(wrapper + ' [aria-current="page"]');

  for (let index = 0; index < 20; index += 1) {
    const match = await readRow(table);
    if (match) {
      if (isRegistered(match)) return { registered: true, alreadyRegistered: true, message: 'Already registered on VTOP for this event.' };
      if (/\blimit\s*exceeded\b|\bfull\b/i.test(match.status)) throw new Error('VTOP_EVENT_FULL');
      if (/\bclosed\b/i.test(match.status)) throw new Error('VTOP_EVENT_CLOSED');
      const cell = page.locator(table + ' tbody tr').nth(match.rowIndex).locator('td').nth(match.actionIndex);
      const action = cell.getByRole('button', { name: 'Register', exact: true });
      if (await action.count() !== 1 || !await action.isVisible() || !await action.isEnabled()) {
        throw new Error('NO_VTOP_REGISTER_ACTION');
      }

      const response = page.waitForResponse((candidate) => {
        const url = new URL(candidate.url());
        return url.origin === new URL(portal).origin &&
          url.pathname === '/vtop/event/swf/registered/doEventRegistraiton' &&
          candidate.request().method() === 'POST';
      }, { timeout: 8000 }).catch(() => null);
      // Invoke the portal's own Register button once. An overlay on this table can intercept pointer clicks.
      await action.dispatchEvent('click', undefined, { timeout: 2000 });
      const submission = await response;
      if (submission?.status() === 401 || /\/(?:login|prelogin)\b/i.test(new URL(page.url()).pathname)) {
        throw new Error('VTOP_SESSION_EXPIRED');
      }
      if (submission?.ok()) {
        const registeredRow = page.locator(registeredTable + ' tbody tr').filter({
          has: page.getByRole('cell', { name: target.title, exact: true }),
          hasText: /\bregistered\b/i,
        });
        await registeredRow.first().waitFor({ state: 'attached', timeout: 2500 }).catch(() => undefined);
        if (await findRegistered() || isRegistered(await readRow(table))) {
          return { registered: true, alreadyRegistered: false, message: 'Registered on VTOP.' };
        }
      }

      // The POST can succeed even if the table replacement is late. Refresh read-only and never submit twice.
      await openEventListing(page).catch(() => undefined);
      if (await findRegistered() || isRegistered(await readRow(table))) {
        return { registered: true, alreadyRegistered: false, message: 'Registered on VTOP.' };
      }
      throw new Error('VTOP_REGISTRATION_UNVERIFIED');
    }

    if (await next.count() === 0 || await next.getAttribute('aria-disabled') === 'true') break;
    const previous = await current.innerText();
    await next.press('Enter');
    await page.waitForFunction((value) => {
      const active = document.querySelector('#dataTable1_wrapper [aria-current="page"]');
      return active && active.textContent.trim() !== value;
    }, previous.trim());
  }
  throw new Error('EVENT_NOT_FOUND');
}
