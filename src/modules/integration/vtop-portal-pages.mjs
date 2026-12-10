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
    const id = target?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1] ?? null;
    const actionColIndex = headers.findIndex((name) => /^(action|status|register|registration status)$/i.test(name));
    const actionText = actionColIndex >= 0 ? row.cells[actionColIndex]?.innerText.trim() ?? '' : '';
    const registeredButton = [...row.querySelectorAll('button, a, span')].some((el) =>
      /^\s*(?:already\s*)?registered\s*$/i.test(el.textContent?.trim() ?? ''));
    return {
      id,
      title,
      organizer: text('Association'),
      venue: text('Venue'),
      eventDate: text('Event Date'),
      eventTime: text('Event Time'),
      registrationDate: text('Registration Date'),
      registered: registeredButton || /^(?:already\s*)?registered$/i.test(actionText),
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

/**
 * Finds the matching VTOP event row on Events -> Event Registration and submits
 * registration directly without leaving VITSY or prompting the user on VTOP.
 * @param {import('playwright-core').Page} page
 * @param {{ eventId?: string; title: string }} target
 */
export async function registerVtopEventOnPage(page, target) {
  await openEventListing(page);
  const pageSize = page.locator('select[name="dataTable1_length"]');
  await pageSize.selectOption('100').catch(() => undefined);

  const next = page.locator(`${wrapper} .page-link`).filter({ hasText: /^\s*Next\s*$/ });
  const current = page.locator(`${wrapper} [aria-current="page"]`);
  const normalizedTitle = target.title.trim().toLowerCase();
  const vtopModalId = target.eventId && /^[A-Z]{2,8}\d{6,20}$/.test(target.eventId) ? target.eventId : null;

  const dialogMessages = [];
  /** @param {import('playwright-core').Dialog} dialog */
  const onDialog = (dialog) => {
    dialogMessages.push(dialog.message());
    void dialog.accept().catch(() => undefined);
  };
  page.on('dialog', onDialog);

  try {
    for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
      const match = await page.evaluate(({ modalId, wantedTitle }) => {
        const listing = document.querySelector('#dataTable1');
        if (!listing?.tHead || !listing.tBodies.length) return null;
        const headers = [...listing.tHead.rows[0].cells].map((c) => c.innerText.trim());
        const titleIdx = headers.indexOf('Event Title');
        if (titleIdx < 0) return null;

        const rows = [...listing.tBodies[0].rows];
        for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
          const row = rows[rowIndex];
          if (row.cells.length !== headers.length) continue;
          const modalTrigger = row.querySelector('button[data-toggle="modal"]')?.getAttribute('data-target');
          const rowModalId = modalTrigger?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1] ?? null;
          const rowTitle = row.cells[titleIdx]?.innerText.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
          if ((modalId && rowModalId === modalId) || rowTitle === wantedTitle) {
            const actionControls = [...row.querySelectorAll('button, a, input[type="submit"], input[type="button"]')];
            const already = actionControls.some((el) =>
              /^\s*(?:already\s*)?registered\s*$/i.test((el.textContent || el.getAttribute('value') || '').trim())
            ) || /\balready\s*registered\b/i.test(row.innerText);
            return { rowIndex, rowModalId, already };
          }
        }
        return null;
      }, { modalId: vtopModalId, wantedTitle: normalizedTitle });

      if (match) {
        if (match.already) {
          return { registered: true, alreadyRegistered: true, message: 'Already registered on VTOP for this event.' };
        }

        const rowLocator = page.locator('#dataTable1 tbody tr').nth(match.rowIndex);
        const directAction = rowLocator
          .locator('button, a, input[type="submit"], input[type="button"]')
          .filter({ hasText: /register|enroll|join|apply/i })
          .filter({ hasNotText: /registered/i })
          .first();

        if (await directAction.count()) {
          await directAction.click();
        } else if (match.rowModalId) {
          await rowLocator.locator(`button[data-target="#${match.rowModalId}"]`).first().click();
        } else {
          throw new Error('NO_VTOP_REGISTER_ACTION');
        }

        await page.waitForTimeout(350);

        // If VTOP opened an in-page Bootstrap modal or SweetAlert confirmation dialog, auto-confirm it.
        const modalConfirm = page
          .locator('.modal.show button, .modal.show input[type="submit"], .modal.show input[type="button"], .swal2-confirm')
          .filter({ hasText: /register|confirm|yes|ok|submit|proceed|apply/i })
          .first();
        if (await modalConfirm.isVisible().catch(() => false)) {
          await modalConfirm.click();
          await page.waitForTimeout(450);
        } else {
          const modalSubmit = page.locator('.modal.show form button[type="submit"], .modal.show form input[type="submit"]').first();
          if (await modalSubmit.isVisible().catch(() => false)) {
            await modalSubmit.click();
            await page.waitForTimeout(450);
          }
        }

        const statusText = await page.evaluate(() => {
          const nodes = [...document.querySelectorAll('.alert, #swal2-html-container, #swal2-title, .toast-message, .text-success, .text-danger')];
          return nodes.map((n) => n.textContent?.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
        });
        const combined = [statusText, ...dialogMessages].filter(Boolean).join(' ').trim();
        if (/session.*expired|login/i.test(page.url()) || /vtopLoginForm/i.test(await page.content())) {
          throw new Error('VTOP_SESSION_EXPIRED');
        }
        if (/error|failed|unable|closed|full|not eligible/i.test(combined) && !/already\s*registered|success/i.test(combined)) {
          throw new Error(combined);
        }
        const already = /already\s*registered/i.test(combined);
        return {
          registered: true,
          alreadyRegistered: already,
          message: already ? 'Already registered on VTOP for this event.' : (combined || 'Registered on VTOP.'),
        };
      }

      if (await next.count() === 0 || await next.getAttribute('aria-disabled') === 'true') break;
      const previous = await current.innerText().catch(() => '');
      await next.press('Enter');
      await page.waitForFunction((value) => {
        const active = document.querySelector('#dataTable1_wrapper [aria-current="page"]');
        return active && active.textContent.trim() !== value;
      }, previous.trim()).catch(() => undefined);
    }
    throw new Error('EVENT_NOT_FOUND');
  } finally {
    page.off('dialog', onDialog);
  }
}

