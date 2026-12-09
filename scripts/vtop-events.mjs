/* global document */
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { vtopProfileDir, writeVtopFeed } from './vtop-state.mjs';
import { restoreVtopCookies, saveVtopCookies } from './vtop-cookies.mjs';

const portal = 'https://vtop.vit.ac.in/';
const dashboard = new URL('/vtop/content', portal).href;
const table = '#dataTable1';
const wrapper = '#dataTable1_wrapper';

function eventsMenu(page) {
  return page.locator('.hmenuItem').filter({ hasText: /^\s*Events\s*$/ });
}

async function portalNeedsLogin(page) {
  const url = new URL(page.url());
  if (url.origin !== new URL(portal).origin) return false;
  if (/^\/vtop\/(?:open\/page|login|prelogin)\/?$/i.test(url.pathname)) return true;
  return page.locator('input[type="password"], #gateProceed').first().isVisible();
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

async function openEventListing(page) {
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

async function run(interactive) {
  await mkdir(vtopProfileDir, { recursive: true, mode: 0o700 });
  const context = await chromium.launchPersistentContext(vtopProfileDir, {
    channel: 'chrome', headless: !interactive, viewport: { width: 1280, height: 800 },
    acceptDownloads: false, timeout: 30_000,
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(10_000);
  try {
    await restoreVtopCookies(context).catch(() => {
      if (!interactive) console.warn('The saved VTOP session could not be read.');
    });
    await page.goto(dashboard, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (interactive) {
      if (!await eventsMenu(page).isVisible()) await page.goto(portal, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      console.info('Sign in to VTOP and complete any verification in the dedicated Chrome window. VITSY will fetch the feed automatically.');
      await eventsMenu(page).waitFor({ state: 'visible', timeout: 15 * 60_000 });
    }
    await openEventListing(page);
    const snapshot = await captureVtopEvents(page);
    await writeVtopFeed('ready', snapshot);
    await saveVtopCookies(context, dashboard).catch(() => console.warn('The feed was updated, but the VTOP session could not be saved for the next run.'));
    console.info(`VITSY updated from VTOP with ${snapshot.events.length} events.`);
  } catch {
    const state = await portalNeedsLogin(page).catch(() => false) ? 'needs-sign-in' : 'unavailable';
    await writeVtopFeed(state);
    console.error(state === 'needs-sign-in' ? 'VTOP requires a fresh sign-in. Run npm run vtop:connect.' :
      'Couldn’t refresh VTOP. VITSY will keep the last successful feed.');
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv[2] === '--connect').catch(() => {
    console.error('Couldn’t open the dedicated Chrome profile. Check that Chrome is installed and another VTOP sync is not using the profile.');
    process.exitCode = 1;
  });
}
