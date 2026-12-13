import type { Browser, BrowserContextOptions } from 'playwright-core';
import { Errors } from '../../lib/errors.js';

const idleTimeoutMs = 45_000;
let sharedBrowser: Promise<Browser> | undefined;
let lastAccessAt = 0;
let openContexts = 0;

async function launchBrowser(): Promise<Browser> {
  const { chromium } = await import('playwright-core');
  const localChannels = process.platform === 'win32' ? ['msedge', 'chrome'] : [];
  for (const channel of [undefined, ...localChannels]) {
    try {
      return await chromium.launch({ headless: true, channel, timeout: 8_000 });
    } catch {
      // Try the next installed browser channel.
    }
  }
  console.error('No Chromium browser could start for campus portal capture.');
  throw Errors.serviceUnavailable('The campus portal browser is temporarily unavailable.');
}

async function getWarmBrowser(): Promise<Browser> {
  lastAccessAt = Date.now();
  if (!sharedBrowser) {
    const launch = launchBrowser();
    sharedBrowser = launch;
    const forget = () => { if (sharedBrowser === launch) sharedBrowser = undefined; };
    void launch.then(browser => browser.once('disconnected', forget), forget);
  }
  return sharedBrowser;
}

export async function openPortalContext(options?: BrowserContextOptions) {
  if (openContexts >= 3) {
    throw Errors.serviceUnavailable('Campus browser work is busy. Try again in a moment.');
  }
  openContexts++;
  try {
    const context = await (await getWarmBrowser()).newContext(options);
    context.once('close', () => { openContexts--; });
    return context;
  } catch (error) {
    openContexts--;
    throw error;
  }
}

export async function closeIdlePortalBrowser(): Promise<void> {
  const launch = sharedBrowser;
  if (!launch || Date.now() - lastAccessAt < idleTimeoutMs) return;
  const browser = await launch.catch(() => null);
  if (!browser || sharedBrowser !== launch || Date.now() - lastAccessAt < idleTimeoutMs || openContexts) return;
  sharedBrowser = undefined;
  await browser.close().catch(() => undefined);
}

export async function closePortalBrowser(): Promise<void> {
  const launch = sharedBrowser;
  sharedBrowser = undefined;
  if (launch) await launch.then(browser => browser.close()).catch(() => undefined);
}
