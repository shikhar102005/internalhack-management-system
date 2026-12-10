/* global document, Element, window */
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
    const target = cell('Description').querySelector('button[data-toggle="modal"]')?.getAttribute('data-target');
    const id = target?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1] ?? null;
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
  const serverErrors = [];
  /** @param {import('playwright-core').Dialog} dialog */
  const onDialog = (dialog) => {
    dialogMessages.push(dialog.message());
    void dialog.accept().catch(() => undefined);
  };
  /** @param {import('playwright-core').Response} response */
  const onResponse = async (response) => {
    const reqType = response.request().resourceType();
    if (reqType !== 'xhr' && reqType !== 'fetch' && reqType !== 'document') return;
    if (response.status() >= 400) {
      serverErrors.push(`VTOP returned HTTP ${response.status()}`);
      return;
    }
    const contentType = response.headers()['content-type'] ?? '';
    if (!/text|html|json/i.test(contentType)) return;
    const body = await response.text().catch(() => '');
    // Ignore full VTOP dashboard templates that include hidden error modals inside the shell HTML.
    if (body.length > 4000 || /#?navbarDropdown|#?top-hmenu-bar|#?dataTable1/i.test(body)) return;
    const denial = body.match(/access\s*denied|this page is under construction[^<"]*/i)?.[0];
    if (denial) {
      serverErrors.push(denial.replace(/\s+/g, ' ').trim());
    }
  };
  page.on('dialog', onDialog);
  page.on('response', onResponse);

  const dedupeMessages = (...parts) => {
    const seen = new Set();
    const out = [];
    for (const part of parts) {
      for (const chunk of String(part ?? '').split('|')) {
        const clean = chunk.replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
      }
    }
    return out.join(' | ');
  };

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
            const actionColIdx = headers.findIndex((name) => /^(action|status|register|registration status)$/i.test(name));
            const actionText = actionColIdx >= 0 ? row.cells[actionColIdx]?.innerText.replace(/\s+/g, ' ').trim() ?? '' : '';
            const unavailableReason = /\blimit\s*exceeded\b/i.test(actionText)
              ? 'Registration limit exceeded on VTOP for this event.'
              : /\bclosed\b/i.test(actionText)
                ? 'Registration is closed on VTOP for this event.'
                : null;
            return { rowIndex, rowModalId, already, unavailableReason };
          }
        }
        return null;
      }, { modalId: vtopModalId, wantedTitle: normalizedTitle });

      if (match) {
        if (match.already) {
          return { registered: true, alreadyRegistered: true, message: 'Already registered on VTOP for this event.' };
        }
        if (match.unavailableReason) {
          throw new Error(match.unavailableReason);
        }

        /** @param {import('playwright-core').Locator} locator */
        const forceClick = async (locator) => {
          await locator.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => undefined);
          await locator.click({ force: true });
        };

        const modalSelectors = '.modal.show, .modal.in, .modal[style*="display: block"], .modal[style*="display:block"], .jconfirm, .jconfirm-box, .bootbox, .swal2-popup, .sweet-alert, [role="dialog"], [aria-modal="true"]';
        const confirmButtonSelector = `:is(${modalSelectors}) :is(button, a, .bootbox-accept, .swal2-confirm, button.confirm):visible`;
        const confirmInputSelector = `:is(${modalSelectors}) input:is([type="submit"], [type="button"]):visible`;
        const inlineActionSelector = ':is(#b5-page, #page_outline, #page-wrapper, main, form) :is(button, input[type="submit"], input[type="button"], a):visible';

        const findConfirmControl = async () => {
          const modalBtn = page
            .locator(confirmButtonSelector)
            .filter({ hasText: /register|confirm|yes|ok|submit|proceed|apply|agree|save/i })
            .filter({ hasNotText: /cancel|close|\bback\b|\bno\b/i })
            .first();
          if (await modalBtn.count().catch(() => 0)) {
            return modalBtn;
          }

          const modalInputs = page.locator(confirmInputSelector);
          const inputCount = await modalInputs.count().catch(() => 0);
          for (let idx = 0; idx < inputCount; idx += 1) {
            const candidate = modalInputs.nth(idx);
            const val = (await candidate.getAttribute('value').catch(() => '')) ?? '';
            if (/register|confirm|yes|ok|submit|proceed|apply|save/i.test(val) && !/cancel|close|\bback\b|\bno\b/i.test(val)) {
              return candidate;
            }
          }

          // Some VTOP actions swap `#dataTable1` for an inline confirmation panel/form instead of a modal.
          const tableVisible = await page.locator('#dataTable1').isVisible().catch(() => false);
          if (!tableVisible) {
            const inlineButtons = page
              .locator(inlineActionSelector)
              .filter({ hasText: /register|confirm|yes|ok|submit|proceed|apply|agree|save/i })
              .filter({ hasNotText: /cancel|close|\bback\b|\bno\b/i });
            const inlineCount = await inlineButtons.count().catch(() => 0);
            for (let idx = 0; idx < inlineCount; idx += 1) {
              const candidate = inlineButtons.nth(idx);
              const inNav = await candidate.evaluate((el) => Boolean(el.closest('#top-hmenu-bar, header, nav, .sidebar, #vtop-side-menu'))).catch(() => true);
              if (!inNav) return candidate;
            }
          }
          return null;
        };

        const clickVisibleConfirmation = async () => {
          const checkboxes = page.locator(modalSelectors).locator('input[type="checkbox"]:visible');
          const boxCount = await checkboxes.count().catch(() => 0);
          if (boxCount === 1 && !(await checkboxes.first().isChecked().catch(() => true))) {
            await checkboxes.first().check({ force: true }).catch(() => undefined);
          }

          const targetBtn = await findConfirmControl();
          if (!targetBtn) return false;
          await forceClick(targetBtn);
          return true;
        };

        const rowLocator = page.locator('#dataTable1 tbody tr').nth(match.rowIndex);
        const directAction = rowLocator
          .locator('button, a, input[type="submit"], input[type="button"]')
          .filter({ hasText: /register|enroll|join|apply/i })
          .filter({ hasNotText: /registered/i })
          .first();

        const beforeClickServerCount = serverErrors.length;
        if (await directAction.count()) {
          await forceClick(directAction);
        } else if (match.rowModalId) {
          await forceClick(rowLocator.locator(`button[data-target="#${match.rowModalId}"]`).first());
        } else {
          throw new Error('NO_VTOP_REGISTER_ACTION');
        }

        // Wait specifically for an async confirmation control, visible status alert, or table change (up to 3.5s)
        // instead of racing against `networkidle` which resolves early when VTOP is momentarily idle.
        const anyConfirmTrigger = page
          .locator(`${confirmButtonSelector}, ${confirmInputSelector}`)
          .filter({ hasNotText: /cancel|close|\bback\b|\bno\b/i })
          .first();
        const visibleAlertTrigger = page
          .locator('.alert:visible, #swal2-html-container:visible, #swal2-title:visible, .sweet-alert:visible, .toast-message:visible')
          .first();

        for (let round = 0; round < 2; round += 1) {
          await Promise.race([
            anyConfirmTrigger.waitFor({ state: 'visible', timeout: 3500 }).catch(() => undefined),
            visibleAlertTrigger.waitFor({ state: 'visible', timeout: 3500 }).catch(() => undefined),
            directAction.waitFor({ state: 'detached', timeout: 3500 }).catch(() => undefined),
            page.locator('#dataTable1').waitFor({ state: 'hidden', timeout: 3500 }).catch(() => undefined),
            page.waitForTimeout(2500),
          ]);
          await page.waitForTimeout(250);
          const clicked = await clickVisibleConfirmation();
          if (!clicked) break;
          await Promise.race([
            anyConfirmTrigger.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => undefined),
            visibleAlertTrigger.waitFor({ state: 'visible', timeout: 3000 }).catch(() => undefined),
            page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => undefined),
          ]);
          await page.waitForTimeout(350);
        }

        if (/session.*expired|login/i.test(page.url()) || /vtopLoginForm/i.test(await page.content())) {
          throw new Error('VTOP_SESSION_EXPIRED');
        }

        const inspectRegistrationState = () => page.evaluate(({ modalId, wantedTitle }) => {
          const isNodeVisible = (el) => {
            if (!(el instanceof Element)) return false;
            if (el.closest('#dataTable1, #top-hmenu-bar, nav, .modal:not(.show):not(.in):not([style*="display: block"]):not([style*="display:block"])')) {
              return false;
            }
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
            return el.getClientRects().length > 0;
          };

          const alertNodes = [
            ...document.querySelectorAll('.alert, #swal2-html-container, #swal2-title, .sweet-alert h2, .sweet-alert p, .toast-message, .text-success, .text-danger'),
          ].filter(isNodeVisible);
          const statusText = alertNodes
            .map((n) => n.textContent?.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(' | ');

          const modalText = [
            ...document.querySelectorAll('.modal.show .modal-body, .modal.in .modal-body, .modal[style*="display: block"] .modal-body, .modal[style*="display:block"] .modal-body, .jconfirm-content'),
          ]
            .filter(isNodeVisible)
            .map((n) => n.textContent?.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(' | ');

          const contentRoot = document.querySelector('#b5-page, #page_outline, #page-wrapper, main');
          const visiblePageError = contentRoot && !document.querySelector('#dataTable1')
            ? (contentRoot.textContent?.match(/access\s*denied|this page is under construction[^.!]*[.!]{0,3}/i)?.[0]?.replace(/\s+/g, ' ').trim() ?? '')
            : '';

          const otherTables = [...document.querySelectorAll('table')].filter((t) => t.id !== 'dataTable1');
          const inRegisteredTable = otherTables.some((tableEl) =>
            [...tableEl.querySelectorAll('tbody tr')].some((r) => {
              const rowTxt = (r.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
              const rowModalTrigger = r.querySelector('button[data-toggle="modal"]')?.getAttribute('data-target');
              const rModalId = rowModalTrigger?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1] ?? null;
              return ((modalId && rModalId === modalId) || (wantedTitle && rowTxt.includes(wantedTitle))) &&
                /\bregistered\b/i.test(rowTxt);
            })
          );

          const upcoming = document.querySelector('#dataTable1');
          const hasUpcomingTable = Boolean(upcoming?.tHead && upcoming.tBodies.length);
          let upcomingStillOpen = false;
          let upcomingMarkedRegistered = false;
          if (upcoming?.tHead && upcoming.tBodies.length) {
            const hdrs = [...upcoming.tHead.rows[0].cells].map((c) => c.innerText.trim());
            const tIdx = hdrs.indexOf('Event Title');
            for (const r of [...upcoming.tBodies[0].rows]) {
              if (r.cells.length !== hdrs.length) continue;
              const rowTrig = r.querySelector('button[data-toggle="modal"]')?.getAttribute('data-target');
              const rId = rowTrig?.match(/^#([A-Z]{2,8}\d{6,20})$/)?.[1] ?? null;
              const rTitle = tIdx >= 0 ? r.cells[tIdx]?.innerText.replace(/\s+/g, ' ').trim().toLowerCase() : '';
              if ((modalId && rId === modalId) || (wantedTitle && rTitle === wantedTitle)) {
                const controls = [...r.querySelectorAll('button, a, input[type="submit"], input[type="button"]')];
                const hasRegisterBtn = controls.some((el) =>
                  /register|enroll|join|apply/i.test((el.textContent || el.getAttribute('value') || '').trim()) &&
                  !/registered/i.test((el.textContent || el.getAttribute('value') || '').trim())
                );
                if (hasRegisterBtn) upcomingStillOpen = true;
                if (/\bregistered\b/i.test(r.innerText)) upcomingMarkedRegistered = true;
              }
            }
          }

          return {
            statusText,
            modalText,
            visiblePageError,
            hasUpcomingTable,
            inRegisteredTable,
            upcomingStillOpen,
            upcomingMarkedRegistered,
          };
        }, { modalId: vtopModalId, wantedTitle: normalizedTitle });

        let state = await inspectRegistrationState();
        const clickServerErrors = serverErrors.slice(beforeClickServerCount);
        let combined = dedupeMessages(state.statusText, state.visiblePageError, ...dialogMessages, ...clickServerErrors);

        const failurePattern = /error|failed|unable|closed|full|not eligible|limit\s*exceeded|access\s*denied|under\s*construction|unauthorized|forbidden/i;
        if (failurePattern.test(combined) && !/already\s*registered|success/i.test(combined)) {
          throw new Error(combined);
        }

        const explicitSuccess = /\b(?:registered\s+successfully|successfully\s+registered|already\s+registered|registration\s+confirmed|event\s+registered)\b/i.test(combined);
        if (!state.inRegisteredTable && !state.upcomingMarkedRegistered && (state.upcomingStillOpen || !explicitSuccess)) {
          // Reload Event Registration once to read the latest UPCOMING + REGISTERED EVENTS tables from VTOP.
          await openEventListing(page).catch(() => undefined);
          await pageSize.selectOption('100').catch(() => undefined);
          await page.waitForTimeout(300);
          state = await inspectRegistrationState();
          combined = dedupeMessages(combined, state.statusText, state.visiblePageError);
        }

        const verified = state.inRegisteredTable || state.upcomingMarkedRegistered ||
          (state.hasUpcomingTable && !state.upcomingStillOpen && !failurePattern.test(combined)) ||
          explicitSuccess;
        if (!verified) {
          throw new Error(
            combined ||
            state.modalText ||
            'VTOP did not confirm registration for this event. Open VTOP to complete any additional fields.'
          );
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
    page.off('response', onResponse);
  }
}

