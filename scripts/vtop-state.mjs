import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const vtopStateDir = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'state'), 'VITSY', 'vtop');
export const vtopProfileDir = join(vtopStateDir, 'chrome-profile');
export const vtopFeedEndpoint = '/__vitsy/vtop-events';
const feedFile = join(vtopStateDir, 'feed.json');

export async function readVtopFeed() {
  try {
    return JSON.parse(await readFile(feedFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'not-connected', attemptedAt: null, snapshot: null };
    throw error;
  }
}

export async function writeVtopFeed(state, snapshot) {
  await mkdir(vtopStateDir, { recursive: true, mode: 0o700 });
  const previous = snapshot === undefined ? await readVtopFeed() : undefined;
  const feed = { state, attemptedAt: new Date().toISOString(), snapshot: snapshot ?? previous?.snapshot ?? null };
  const pending = join(vtopStateDir, `feed-${randomUUID()}.tmp`);
  try {
    await writeFile(pending, JSON.stringify(feed), { mode: 0o600 });
    await rename(pending, feedFile);
  } finally {
    await rm(pending, { force: true });
  }
  return feed;
}
