import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { captureVtopEvents, eventsMenu, openEventListing } from '../src/modules/integration/vtop-portal-pages.mjs';
export { captureVtopEvents, readVtopEventPage } from '../src/modules/integration/vtop-portal-pages.mjs';
import { vtopProfileDir, writeVtopFeed } from './vtop-state.mjs';
import { restoreVtopCookies, saveVtopCookies } from './vtop-cookies.mjs';

const portal = 'https://vtop.vit.ac.in/';
const dashboard = new URL('/vtop/content', portal).href;
async function portalNeedsLogin(page) {
  const url = new URL(page.url());
  if (url.origin !== new URL(portal).origin) return false;
  if (/^\/vtop\/(?:open\/page|login|prelogin)\/?$/i.test(url.pathname)) return true;
  return page.locator('input[type="password"], #gateProceed').first().isVisible();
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
