import { setTimeout as delay } from 'node:timers/promises';
import { load } from 'cheerio';
import type { Dialog, Locator, Page, Request } from 'playwright-core';
import {
  findNsAcademicBlock, findNsWorkCategory, nsAcademicBlockNames, nsOptionKey, nsVenueTypes, type NsVenueType,
} from '../../../shared/ns-options.js';
import type { UserProfile } from '../../generated/prisma/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import type { NsFillInput } from './ns-autofill.service.js';
import { expectedVtopRegistration, readVtopConnection, vtopStudentDashboard } from './vtop-student-sync.js';

const vtopOrigin = new URL(vtopStudentDashboard).origin;

export async function openNsForm(page: Page, user: UserProfile): Promise<Locator> {
  await page.goto(vtopStudentDashboard, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  if (new URL(page.url()).origin !== vtopOrigin || /\/vtop\/(?:login|open\/page|prelogin)\/?$/i.test(new URL(page.url()).pathname)) {
    throw Errors.unauthorized('VTOP session expired. Reconnect VTOP in Alerts & Account.');
  }
  const identity = await page.locator('#navbarDropdown').textContent({ timeout: 8000 }).catch(() => null);
  const regNo = identity?.match(/\b([A-Z0-9]+)\s*\(STUDENT\)/i)?.[1];
  if (!regNo) throw Errors.unauthorized('VTOP student session could not be verified. Reconnect VTOP in Alerts & Account.');
  const expected = expectedVtopRegistration(user, user.vtopUsername ?? '', readVtopConnection(user.vtopCookiesEncrypted) ?? undefined);
  if (expected && expected.toUpperCase() !== regNo.toUpperCase()) {
    throw Errors.forbidden('VTOP signed in as a different student. Connect your student portal in Alerts & Account.');
  }

  return openNsApplicationForm(page);
}

export async function openNsApplicationForm(page: Page): Promise<Locator> {
  const permissionLabel = /^\s*Request\s+(?:Late\s+Hour\s+)?Permission\s*$/i;
  const menu = page.locator('a, button').filter({ hasText: /^\s*Late\s+Hour\s+Requests?\s*$/i })
    .or(page.locator('a[data-urltext*="hostels/late/hour" i], button[data-urltext*="hostels/late/hour" i]')
      .filter({ hasText: /^\s*Late\s+Hour\b/i }));
  const visibleMenu = menu.filter({ visible: true }).first();
  const services = page.locator('a, button, .hmenuItem')
    .filter({ hasText: /^\s*(?:Online\s+)?Services\s*$/i }).filter({ visible: true }).first();
  const permission = page.locator('a, button').filter({ hasText: permissionLabel })
    .or(page.locator('input[value="Request Permission" i], input[value="Request Late Hour Permission" i]'))
    .filter({ visible: true }).first();
  const brief = page.locator('textarea').filter({ visible: true }).first();
  const blocked = page.getByText(/already\s+(?:an?\s+)?approved request|one request at a time|(?:not eligible|not allowed) to (?:apply|request)/i)
    .filter({ visible: true }).first();
  const application = brief.or(blocked).first();
  try {
    await visibleMenu.or(services).or(permission).or(application).first().waitFor({ state: 'visible', timeout: 8_000 });
    if (!await application.isVisible() && !await permission.isVisible()) {
      if (!await visibleMenu.isVisible() && await services.isVisible()) await services.click({ timeout: 4_000 });
      await visibleMenu.click({ timeout: 7_000 });
    }
    await permission.or(application).first().waitFor({ state: 'visible', timeout: 10_000 });
    if (!await application.isVisible()) await permission.click({ timeout: 5_000 });
    await application.waitFor({ state: 'visible', timeout: 10_000 });
  } catch {
    if (/\/vtop\/(?:login|open\/page|prelogin)\/?$/i.test(new URL(page.url()).pathname) ||
        await page.locator('#vtopLoginForm, #gateProceed').filter({ visible: true }).count().catch(() => 0)) {
      throw Errors.unauthorized('VTOP session expired. Reconnect VTOP in Alerts & Account.');
    }
    throw Errors.serviceUnavailable('The late-hour form did not open in VTOP. Try again or open Late Hour Request in the student portal.');
  }
  if (await blocked.isVisible()) throw Errors.conflict('VTOP is blocking a new late-hour application. Check your existing requests in the student portal.');
  const form = brief.locator('xpath=ancestor::form[1]');
  if (await form.count() !== 1) throw Errors.serviceUnavailable('VTOP loaded the page but the late-hour application form could not be identified.');
  return form;
}

export function nsPortalSubmissionProblem(body: string) {
  if (!body.trim()) return undefined;
  const $ = load(body);
  if ($('#vtopLoginForm, #gateProceed').length) return { sessionExpired: true };

  $('script, style, template, [hidden], [aria-hidden="true"]').remove();
  const text = (value: string) => value.replace(/\s+/g, ' ').trim();
  const notice = $(
    '.alert-danger, .alert-warning, .invalid-feedback, .text-danger, #errorMessage, h3, h4, h5, h6, [role="alert"]',
  ).map((_, element) => text($(element).text())).get();
  const shortReply = text($('body').text());
  if (shortReply.length <= 350 && !$('form, table').length) notice.push(shortReply);
  const expired = /\b(?:session\s+(?:has\s+)?expired|login required|please (?:log|sign) in again)\b/i;
  if (notice.some((message) => expired.test(message))) return { sessionExpired: true };

  const rejection = /\b(?:already[^.]*\b(?:request|applied|submitted|exists)\b|one request at a time|not\s+(?:(?:been|successfully)\s+)*(?:allowed|eligible|accepted|submitted|saved|applied|available|valid|enabled|permitted)|must be|denied|failed|unsuccessful|invalid|rejected|required|unable to|cannot|could not|please\s+(?:select|enter|choose)|(?:server|application|validation|unexpected|internal) error)\b/i;
  const message = notice.find((value) => value && value.length <= 500 && rejection.test(value));
  return message ? { sessionExpired: false, message } : undefined;
}

export async function submitNsPortalForm(page: Page, form: Locator) {
  const lateHourSubmitPath = '/vtop/hostels/late/hour/student/request/8';
  const portalSubmit = form.locator('button#submitButton1[data-urltext$="hostels/late/hour/student/request/8"]');
  const submit = await portalSubmit.count() === 1 ? portalSubmit : form.locator('button,input[type="submit"],input[type="button"]').filter({
    hasText: /^\s*(?:Submit(?:\s+Request)?|Apply(?:\s+Now)?)\s*$/i,
  }).or(form.locator('input[value="Submit" i],input[value="Submit Request" i],input[value="Apply" i]')).filter({ visible: true });
  if (await submit.count() !== 1 || !await submit.isVisible() || !await submit.isEnabled()) {
    return { sent: false, message: 'VTOP did not expose an enabled Submit Request button.' };
  }

  function isSubmission(request: Request) {
    const url = new URL(request.url());
    return request.method() === 'POST' && url.origin === vtopOrigin && url.pathname === lateHourSubmitPath;
  }
  let started = false;
  const onRequest = (request: Request) => { if (isSubmission(request)) started = true; };
  const onDialog = async (dialog: Dialog) => {
    if (dialog.type() === 'confirm' && /\b(?:apply|submit)\b/i.test(dialog.message())) await dialog.accept();
    else await dialog.dismiss();
  };
  page.on('request', onRequest);
  page.on('dialog', onDialog);
  try {
    const reply = page.waitForResponse((response) => isSubmission(response.request()), { timeout: 15000 }).catch(() => null);
    // Trial checks hit-testing before any action has a chance to submit.
    const clickable = await submit.click({ trial: true, timeout: 2_000 }).then(() => true, () => false);
    try {
      if (clickable) await submit.click({ timeout: 5_000 });
      else {
        await submit.focus({ timeout: 3_000 });
        await submit.press('Enter', { timeout: 3_000 });
      }
    } catch {
      // The portal may have started the request before Playwright reported an action failure.
    }
    const response = await reply;
    if (response?.status() === 401) throw Errors.unauthorized('VTOP session expired. Reconnect VTOP in Alerts & Account.');
    if (response?.ok()) {
      const body = await Promise.race([response.text().catch(() => ''), delay(5000, '', { ref: false })]);
      const problem = nsPortalSubmissionProblem(body);
      if (problem?.sessionExpired) throw Errors.unauthorized('VTOP session expired. Reconnect VTOP in Alerts & Account.');
      if (problem?.message) return { sent: false, portalMessage: problem.message, message: 'VTOP rejected the late-hour application.' };
      if (/\b(?:successfully\s+(?:submitted|applied|saved)|(?:submitted|applied|saved)\s+successfully|application has been (?:submitted|saved)|request (?:has been )?(?:submitted|saved))\b/i.test(load(body).root().text())) {
        return { sent: true, message: 'Late-hour application sent to VTOP.' };
      }
      return { sent: false, unconfirmed: true, message: 'VTOP received the request without confirming the result. Check your Late Hour Request history before submitting again.' };
    }
    if (response && response.status() >= 400 && response.status() < 500) {
      return { sent: false, message: `VTOP refused the application request (HTTP ${response.status()}).` };
    }
    if (response) return { sent: false, unconfirmed: true, message: `VTOP returned HTTP ${response.status()} while handling the application.` };
  } catch (error) {
    if (error instanceof AppError) throw error;
  } finally {
    page.off('request', onRequest);
    page.off('dialog', onDialog);
  }
  return started
    ? { sent: false, unconfirmed: true, message: 'The connection to VTOP timed out during submission.' }
    : { sent: false, message: 'The VTOP form could not send the application.' };
}

export async function fillNsPortalApplication(page: Page, form: Locator, fields: NsFillInput) {
  function to12HourVariants(hhmm: string): string[] {
    const [hStr, mStr] = hhmm.split(':');
    const h = Number(hStr ?? 0);
    const m = mStr ?? '00';
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return [
      hhmm,
      `${String(h12).padStart(2, '0')}:${m} ${period}`,
      `${h12}:${m} ${period}`,
    ];
  }

  function toDmyDate(iso: string): string {
    const [y, m, d] = iso.split('-');
    return y && m && d ? `${d}-${m}-${y}` : iso;
  }

  interface NsControl {
    key: string;
    labelPatterns: string[];
    fallbackSelectors: string[];
    preferredValues: string[];
    date?: boolean;
    code?: boolean;
    waitForOptions?: boolean;
  }

  function formControls(opts: NsControl) {
    const labels = new RegExp(opts.labelPatterns.join('|'), 'i');
    return form.getByLabel(labels).or(form.locator(opts.fallbackSelectors.join(', '))).filter({ visible: true });
  }

  async function selectPortalOption(control: Locator, value: string) {
    if (await control.inputValue() === value) return true;
    const { action, section } = await control.evaluate((element) => ({
      action: element.getAttribute('data-urltext'),
      section: element.getAttribute('data-effectdivision'),
    }));
    const endpoint = action ? new URL(action, vtopStudentDashboard) : null;
    const target = section ? page.locator(`[id=${JSON.stringify(section)}]`) : null;
    if (!endpoint || endpoint.origin !== vtopOrigin || !target || await target.count() !== 1) {
      await control.selectOption(value);
      return await control.inputValue() === value;
    }

    const original = await target.evaluateHandle((element) => element.firstElementChild);
    try {
      const response = page.waitForResponse((reply) => {
        const url = new URL(reply.url());
        return url.origin === endpoint.origin && url.pathname === endpoint.pathname;
      }, { timeout: 7500 }).catch(() => null);
      await control.selectOption(value);
      const reply = await response;
      if (!reply?.ok()) return false;
      await page.waitForFunction(({ id, original }) => {
        const section = document.getElementById(id);
        return section && (original ? !original.isConnected : Boolean(section.firstElementChild));
      }, { id: section!, original }, { timeout: 5000 });
      return await control.inputValue() === value;
    } finally {
      await original.dispose();
    }
  }

  async function fillLabeledControl(opts: NsControl): Promise<boolean> {
    if (!opts.preferredValues.some((value) => value.trim())) return false;
    const controls = formControls(opts);
    const timeout = opts.waitForOptions ? 4000 : 0;
    try {
      if (timeout) await controls.first().waitFor({ state: 'visible', timeout });
      if (await controls.count() !== 1) return false;
      const loc = controls.first();
      const meta = await loc.evaluate((el) => ({
        tag: el.tagName.toLowerCase(), type: (el as HTMLInputElement).type,
        readOnly: (el as HTMLInputElement).readOnly,
        format: el.getAttribute('placeholder') ?? el.getAttribute('data-date-format') ?? '',
      }));
      if (meta.tag === 'select') {
        const normalize = opts.key === 'faculty'
          ? (value: string) => nsOptionKey(value.trim().replace(/^\d+[.\s:-]+/, '').replace(/^(?:dr|prof|mr|mrs|ms)\.?\s+/i, ''))
          : nsOptionKey;
        const until = Date.now() + timeout;
        do {
          const options = await loc.locator('option').evaluateAll((elements) => elements.map((element) => ({
            value: (element as HTMLOptionElement).value,
            text: (element as HTMLOptionElement).text,
            disabled: (element as HTMLOptionElement).disabled,
          })));
          const valid = options.filter((option) => option.value && option.value !== '0' && !option.disabled &&
            !/^[\s-]*(?:select|choose)\b/i.test(option.text));
          for (const preferred of opts.preferredValues) {
            const key = normalize(preferred);
            if (!key || await loc.isDisabled()) continue;
            const matches = valid.filter((option) => normalize(option.text) === key ||
              option.value.trim().toLowerCase() === preferred.trim().toLowerCase() ||
              (opts.code && new RegExp(`^${key}\\b`, 'i').test(option.text.trim())));
            const value = matches.length === 1 ? matches[0]?.value : undefined;
            if (!value) continue;
            return await selectPortalOption(loc, value);
          }
          if (Date.now() >= until) break;
          await delay(120);
        } while (Date.now() < until);
        return false;
      }

      if (await loc.isDisabled()) return false;
      const requested = opts.preferredValues[0];
      if (!requested) return false;
      if (opts.date && meta.readOnly && meta.type !== 'date') {
        return await loc.evaluate((el, iso) => {
          type DatePicker = { hasClass(name: string): boolean; data(name: string): unknown; datepicker(method: string, value?: Date): Date | DatePicker; trigger(name: string): void };
          const jquery = (window as Window & { jQuery?: (element: Element) => DatePicker }).jQuery;
          const picker = jquery?.(el);
          if (!picker?.datepicker) return false;
          const parts = iso.split('-').map(Number);
          const requested = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
          if (picker.hasClass('hasDatepicker')) picker.datepicker('setDate', requested);
          else if (picker.data('datepicker')) picker.datepicker('update', requested);
          else return false;
          const selected = picker.datepicker('getDate');
          if (!(selected instanceof Date) || selected.getTime() !== requested.getTime()) return false;
          picker.trigger('change');
          return true;
        }, requested);
      }

      const val = opts.date && meta.type !== 'date' && !/^y/i.test(meta.format) ? toDmyDate(requested) : requested;
      await loc.fill(val);
      await loc.blur();
      return await loc.inputValue() === val;
    } catch {
      return false;
    }
  }

  const filledFields: string[] = [];
  const room = fields.venue ?? '';
  const academicBlock = fields.academicBlock ?? findNsAcademicBlock(room);
  const venueLabel = nsVenueTypes[fields.venueType as NsVenueType] ?? fields.venueType;
  const venueDetail = nsOptionKey(room) === nsOptionKey(venueLabel) ? '' : room;
  const workCategory = findNsWorkCategory(fields.workRelatedTo);
  const blockNames = academicBlock ? nsAcademicBlockNames(academicBlock) : [];
  const blockControl: NsControl = {
    key: 'academicBlock',
    labelPatterns: ['^(?:Select )?Academic Block$'],
    fallbackSelectors: ['select[name*="block" i]', 'select[id*="block" i]'],
    preferredValues: [...blockNames, ...blockNames.slice(1).map((alias) => `${alias} - ${academicBlock}`)],
    waitForOptions: true,
  };
  const venueControl: NsControl = {
    key: 'venue',
    labelPatterns: ['^(?:Select )?Venue$', '^(?:Select )?Room(?: Number)?$'],
    fallbackSelectors: [
      'select[name*="venue" i]:not([name*="type" i]):not([name*="block" i])',
      'select[id*="venue" i]:not([id*="type" i]):not([id*="block" i])',
      'input[name*="venue" i]:not([name*="type" i]):not([name*="block" i])', '#venue',
    ],
    preferredValues: [venueDetail],
    waitForOptions: true,
  };
  // VTOP can replace the date and details inputs after a dropdown change.
  const steps: NsControl[] = [
      {
        key: 'schools',
        labelPatterns: ['^Select Schools$'],
        fallbackSelectors: ['select[name*="school" i]', '#school'],
        preferredValues: [fields.school ?? ''],
        code: true,
      },
      {
        key: 'faculty',
        labelPatterns: ['^Select Faculty$', 'Faculty'],
        fallbackSelectors: ['select[name*="faculty" i]', 'input[name*="faculty" i]', '#faculty'],
        preferredValues: [fields.faculty],
        waitForOptions: true,
      },
      {
        key: 'venueType',
        labelPatterns: ['^Venue Type$'],
        fallbackSelectors: ['select[name*="venueType" i]', '#venueType', 'input[name*="venueType" i]'],
        preferredValues: [venueLabel],
      },
      blockControl,
      venueControl,
      {
        key: 'workRelatedTo',
        labelPatterns: ['^Work Related To$'],
        fallbackSelectors: ['select[name*="work" i]', 'input[name*="work" i]', '#workRelatedTo'],
        preferredValues: [workCategory ?? '', fields.workRelatedTo, ...(workCategory === 'Clubs and Chapters' ? ['Clubs/Chapters Work'] : [])],
      },
      {
        key: 'fromTime',
        labelPatterns: ['^Time From$', '^From Time$'],
        fallbackSelectors: ['select[name*="fromTime" i]', 'input[name*="fromTime" i]', '#fromTime'],
        preferredValues: to12HourVariants(fields.fromTime),
        waitForOptions: true,
      },
      {
        key: 'toTime',
        labelPatterns: ['^Time To$', '^To Time$'],
        fallbackSelectors: ['select[name*="toTime" i]', 'input[name*="toTime" i]', '#toTime'],
        preferredValues: to12HourVariants(fields.toTime),
        waitForOptions: true,
      },
      {
        key: 'fromDate',
        labelPatterns: ['^From Date$'],
        fallbackSelectors: ['input[name*="fromDate" i]', '#fromDate'],
        preferredValues: [fields.fromDate],
        date: true,
      },
      {
        key: 'toDate',
        labelPatterns: ['^To Date$'],
        fallbackSelectors: ['input[name*="toDate" i]', '#toDate'],
        preferredValues: [fields.toDate],
        date: true,
      },
      {
        key: 'briefDetail',
        labelPatterns: ['^Brief Details On Work$', 'Brief Detail'],
        fallbackSelectors: ['textarea[name*="detail" i]', 'input[name*="detail" i]', '#briefDetail', 'textarea'],
        preferredValues: [fields.briefDetail],
      },
    ];

  for (const step of steps) {
    if (step === venueControl && academicBlock && filledFields.includes('academicBlock') && findNsAcademicBlock(room) === academicBlock) {
      const number = room.match(/\d+[a-z]?$/i)?.[0];
      if (number) venueControl.preferredValues.push(number);
    }
    if (await fillLabeledControl(step)) filledFields.push(step.key);
  }

  const requiredFields = ['faculty', 'venueType', 'workRelatedTo', 'briefDetail', 'fromDate', 'toDate', 'fromTime', 'toTime'];
  if (fields.venueType === 'ACADEMIC' || fields.venueType === 'LAB' || venueDetail || await formControls(venueControl).count()) {
    requiredFields.push('venue');
  }
  if (await form.locator('select[name*="school" i]:visible, #school:visible').count()) requiredFields.push('schools');
  if (await formControls(blockControl).count()) requiredFields.push('academicBlock');
  const missing = requiredFields.filter((key) => !filledFields.includes(key));
  if (missing.length) {
    const names: Record<string, string> = { schools: 'school', academicBlock: 'academic block', venueType: 'venue type',
      workRelatedTo: 'work category', briefDetail: 'brief detail', fromDate: 'start date', toDate: 'end date',
      fromTime: 'start time', toTime: 'end time' };
    return { sent: false, filledFields, message: `Check these fields against VTOP: ${missing.map((key) => names[key] ?? key).join(', ')}.` };
  }
  if (await form.getAttribute('id') === 'LateHourRequestForm') {
    const expected = {
      lateHourFromDate: [fields.fromDate], lateHourToDate: [fields.toDate],
      fromTime: to12HourVariants(fields.fromTime), toTime: to12HourVariants(fields.toTime),
      details: [fields.briefDetail],
    };
    const retained = await form.evaluate((element, expected) => {
      const data = new FormData(element as HTMLFormElement);
      return Object.entries(expected).every(([name, values]) =>
        data.getAll(name).length === 1 && values.includes(String(data.get(name)).trim()));
    }, expected);
    if (!retained) return { sent: false, filledFields, message: 'VTOP changed the dates, times, or details while filling the form. The application was not sent.' };
  }
  if (fields.submit === false) return { sent: false, filledFields, message: 'The late-hour application fields matched VTOP.' };
  if (!await form.evaluate((element) => element instanceof HTMLFormElement && element.checkValidity())) {
    return { sent: false, filledFields, message: 'VTOP still requires a correction in the late-hour application.' };
  }
  return { ...(await submitNsPortalForm(page, form)), filledFields };
}
