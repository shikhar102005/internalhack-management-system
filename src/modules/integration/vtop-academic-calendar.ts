import type { Locator, Page } from 'playwright-core';
import type { AcademicCalendarMonth, AcademicCalendarResult } from '../../../shared/academic-calendar.js';
import { Errors } from '../../lib/errors.js';
import { verifySignedInVtopStudent } from './vtop-student-sync.js';

const semesterSelect = '#semesterSubId';
const groupSelect = '#classGroupId';
const monthLinks = '#getListForSemester a';
const calendarGrid = '#list-wrapper';
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function calendarMonthKey(label: string, semester: string): string | undefined {
  const normalized = label.trim().toLowerCase();
  const index = months.findIndex((month) => new RegExp(`\\b${month.slice(0, 3).toLowerCase()}(?:${month.slice(3).toLowerCase()})?\\b`).test(normalized));
  if (index < 0) return undefined;
  const explicit = normalized.match(/\b(20\d{2})\b/)?.[1] ?? normalized.match(/(?:\s|-)(\d{2})$/)?.[1];
  const firstYear = Number(semester.match(/\b20\d{2}\b/)?.[0]);
  const year = explicit ? (explicit.length === 2 ? 2000 + Number(explicit) : Number(explicit)) :
    firstYear + (/winter/i.test(semester) && index < 6 ? 1 : 0);
  if (!Number.isInteger(year)) return undefined;
  return `${year}-${String(index + 1).padStart(2, '0')}`;
}

async function options(select: Locator) {
  return await select.evaluate((element) => [...(element as HTMLSelectElement).options]
    .filter((option) => !option.disabled && option.value.trim() && !/^(?:-+\s*)?(?:select|choose)\b/i.test(option.textContent?.trim() ?? ''))
    .map((option) => ({ id: option.value.trim(), name: option.textContent?.trim() ?? '', selected: option.selected })));
}

async function readMonth(grid: Locator, month: string): Promise<AcademicCalendarMonth> {
  const cells = await grid.locator('td').evaluateAll((elements) => elements.flatMap((element) => {
    const labels = [...element.querySelectorAll('span')]
      .filter((span) => !span.querySelector('span'))
      .map((span) => span.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const date = element.getAttribute('data-date');
    const day = date ? Number(date.slice(-2)) : /^\d{1,2}$/.test(labels[0] ?? '') ? Number(labels[0]) : 0;
    if (!day) return [];
    const details = labels.slice(/^\d{1,2}$/.test(labels[0] ?? '') ? 1 : 0);
    return [{ date, day, details: [...new Set(details)] }];
  }));
  const [year, monthNumber] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
  const detailsByDay = new Map<number, string[]>();
  for (const cell of cells) {
    if (cell.day > daysInMonth || (cell.date && !cell.date.startsWith(month + '-'))) continue;
    detailsByDay.set(cell.day, [...new Set([...(detailsByDay.get(cell.day) ?? []), ...cell.details])]);
  }
  if (detailsByDay.size !== daysInMonth) throw new Error('Incomplete VTOP calendar grid');
  return { month, days: Array.from({ length: daysInMonth }, (_, index) => ({
    date: month + '-' + String(index + 1).padStart(2, '0'), details: detailsByDay.get(index + 1) ?? [],
  })) };
}

export async function captureVtopAcademicCalendar(
  page: Page, expectedRegistration: string, preferredSemesterId?: string, groupId?: string,
): Promise<AcademicCalendarResult> {
  if (!await verifySignedInVtopStudent(page, expectedRegistration)) {
    throw Errors.conflict('Reconnect VTOP in Alerts & Account before syncing the calendar.');
  }
  const menu = page.locator('.hmenuItem').filter({ hasText: /^\s*Academics\s*$/ });
  if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
  await page.locator('#MG0001 a').filter({ hasText: /^\s*Academics? Calendar\s*$/i }).press('Enter');
  const semester = page.locator(semesterSelect);
  await semester.waitFor({ state: 'visible' });
  const choices = await options(semester);
  const selectedSemester = choices.find((choice) => choice.id === preferredSemesterId) ??
    choices.find((choice) => choice.selected) ?? choices[0];
  if (!selectedSemester) throw Errors.serviceUnavailable('VTOP has no academic calendar semester available.');
  if (await semester.inputValue() !== selectedSemester.id) await semester.selectOption(selectedSemester.id);

  const group = page.locator(groupSelect);
  await group.locator('option[value]:not([value=""])').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => {
    const select = document.querySelector<HTMLSelectElement>('#classGroupId');
    return [...(select?.options ?? [])].some((option) => Boolean(option.value.trim()) &&
      !option.disabled && !/^(?:-+\s*)?(?:select|choose)\b/i.test(option.textContent?.trim() ?? ''));
  });
  const groupChoices = await options(group);
  const chosen = groupChoices.find((choice) => choice.id === groupId) ??
    (!groupId ? groupChoices.find((choice) => choice.selected) ??
      (groupChoices.length === 1 ? groupChoices[0] : undefined) : undefined);
  if (groupId && !chosen) throw Errors.badRequest('Choose a class group offered by VTOP for this semester.');
  if (!chosen) return { state: 'select-group', semester: selectedSemester.name, groups: groupChoices.map(({ id, name }) => ({ id, name })) };
  const links = page.locator(monthLinks);
  if (await group.inputValue() !== chosen.id || !await links.count()) await group.selectOption(chosen.id);
  await links.first().waitFor({ state: 'visible' });
  const labels = (await links.allTextContents()).map((text) => text.trim());
  if (labels.length > 12) throw new Error('Unexpected number of calendar months');
  const grid = page.locator(calendarGrid);
  const captured: AcademicCalendarMonth[] = [];
  for (const [index, label] of labels.entries()) {
    const month = calendarMonthKey(label, selectedSemester.name);
    if (!month) throw new Error('Unexpected VTOP academic calendar month');
    const [year, monthNumber] = month.split('-').map(Number);
    const title = `${months[monthNumber! - 1]} ${year}`;
    await links.nth(index).press('Enter');
    const renderedMonth = grid.filter({ has: page.getByRole('heading', { name: new RegExp(`^${title}$`, 'i') }) });
    const monthTable = renderedMonth.locator('table:visible').first();
    await monthTable.waitFor({ state: 'visible', timeout: 10_000 });
    captured.push(await readMonth(monthTable, month));
  }
  return { state: 'ready', calendar: { source: 'VTOP', capturedAt: new Date().toISOString(),
    semester: selectedSemester.name, semesterId: selectedSemester.id,
    classGroup: chosen.name, classGroupId: chosen.id, months: captured.sort((a, b) => a.month.localeCompare(b.month)) } };
}
