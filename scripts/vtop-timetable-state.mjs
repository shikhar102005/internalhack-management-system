import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { vtopStateDir } from './vtop-state.mjs';

export const vtopTimetableEndpoint = '/__vitsy/vtop-timetable';
export const timetableRoot = join(vtopStateDir, 'timetables');
export const isTimetableKey = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const newTimetableKey = () => randomBytes(32).toString('hex');

export function timetableDirectory(key) {
  if (!isTimetableKey(key)) throw new Error('Invalid timetable key');
  return join(timetableRoot, createHash('sha256').update(key).digest('hex'));
}

export function accountTimetableDirectory(accountId) {
  return join(timetableRoot, createHash('sha256').update(`vitsy-account:${accountId}`).digest('hex'));
}

export function timetableOwner(directory, registration) {
  return createHash('sha256').update(`${directory.split(/[\\/]/).at(-1)}:${registration.toUpperCase()}`).digest('hex');
}

export async function readTimetableState(directory) {
  try {
    return JSON.parse(await readFile(join(directory, 'timetable.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function readTimetableFeed(key) {
  if (!isTimetableKey(key)) return null;
  const record = await readTimetableState(timetableDirectory(key));
  return record && { state: record.state, snapshot: record.snapshot };
}

export async function writeTimetableState(directory, record) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staged = join(directory, `${randomUUID()}.tmp`);
  try {
    await writeFile(staged, JSON.stringify(record), { mode: 0o600 });
    await rename(staged, join(directory, 'timetable.json'));
  } finally {
    await rm(staged, { force: true });
  }
}

export async function connectedTimetables() {
  let records;
  try {
    records = await readdir(timetableRoot, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return records.filter((entry) => entry.isDirectory() && isTimetableKey(entry.name)).map((entry) => join(timetableRoot, entry.name));
}
