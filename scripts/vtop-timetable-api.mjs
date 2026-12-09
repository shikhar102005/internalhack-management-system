import { spawn } from 'node:child_process';
import { writeFile, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accountTimetableDirectory, connectedTimetables, isTimetableKey, readTimetableFeed, readTimetableState, timetableDirectory, timetableOwner, writeTimetableState } from './vtop-timetable-state.mjs';

const worker = fileURLToPath(new URL('./vtop-timetable.mjs', import.meta.url));
const jobs = new Map();
const attachments = new Set();

function verifiedRegistration(account) {
  // The editable profile registration field is not proof of ownership.
  return account.vitEmail?.match(/(?:^|[._-])(\d{2}[A-Z]{2,5}\d{3,7})@vitstudent\.ac\.in$/i)?.[1];
}

async function previousStudentSnapshot(registration) {
  if (!registration) return null;
  let newest = null;
  for (const directory of await connectedTimetables()) {
    const record = await readTimetableState(directory).catch(() => null);
    if (record?.owner === timetableOwner(directory, registration) && record.snapshot &&
      (!newest || Date.parse(record.snapshot.capturedAt) > Date.parse(newest.capturedAt))) newest = record.snapshot;
  }
  return newest;
}

export async function verifyTimetableAccount(authorization, verify = fetch) {
  if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization ?? '')) return { status: 401 };
  const response = await verify('http://localhost:3000/api/v1/auth/me', {
    headers: { authorization }, redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401 || response.status === 403) return { status: response.status };
  if (!response.ok) throw new Error('Could not verify the VITSY session');
  const { user } = await response.json();
  return typeof user?.id === 'string' && user.id ? { status: 200, account: user } : { status: 401 };
}

export async function handleTimetableRequest(method, authorization, verify = fetch, attachment) {
  if (method === 'GET') {
    const key = authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (key) {
      const feed = await readTimetableFeed(key);
      return { status: feed ? 200 : 404, body: feed };
    }
  }

  const { account, status } = await verifyTimetableAccount(authorization, verify);
  if (!account) return { status, body: { error: { message: status === 403 ?
    'This VITSY account cannot access the VTOP timetable.' : 'Your VITSY session expired. Sign in again to continue.' } } };

  const directory = accountTimetableDirectory(account.id);
  if (method === 'POST') {
    if (attachment !== undefined) {
      if (attachments.has(directory)) return { status: 409, body: { error: { message: 'A timetable is already being linked to this account.' } } };
      attachments.add(directory);
      try {
        return await attachTimetable(directory, account, attachment);
      } finally {
        attachments.delete(directory);
      }
    }
    if (jobs.size && !jobs.has(directory)) {
      return { status: 409, body: { error: { message: 'Another VTOP sign-in is open on this computer. Finish it before connecting.' } } };
    }
    if (!jobs.has(directory)) startConnection(directory, account);
    return { status: 202, body: { state: 'connecting' } };
  }

  const record = await readTimetableState(directory);
  const snapshot = record?.snapshot ?? await previousStudentSnapshot(verifiedRegistration(account));
  return { status: 200, body: {
    state: jobs.has(directory) ? 'connecting' : record?.state ?? (snapshot ? 'needs-sign-in' : 'not-connected'), snapshot,
  } };
}

async function attachTimetable(directory, account, key) {
  const failure = (status, message) => ({ status, body: { error: { message } } });
  if (!isTimetableKey(key)) return failure(400, 'The private timetable link is invalid.');
  const source = timetableDirectory(key);
  const capture = await readTimetableState(source);
  if (!capture?.snapshot || !isTimetableKey(capture.owner)) return failure(404, 'This private timetable isn’t available.');
  const registration = verifiedRegistration(account);
  if (registration && capture.owner !== timetableOwner(source, registration)) {
    return failure(403, 'This timetable belongs to a different VTOP student.');
  }

  const current = await readTimetableState(directory);
  if (current?.snapshot && current.linkedOwner?.source !== basename(source)) {
    return failure(409, 'This VITSY account already has a timetable.');
  }

  const claim = join(source, 'linked-account');
  try {
    await writeFile(claim, basename(directory), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (await readFile(claim, 'utf8') !== basename(directory)) return failure(409, 'This private timetable is already linked.');
  }

  if (!current?.snapshot) await writeTimetableState(directory, {
    ...current,
    state: 'not-connected',
    snapshot: capture.snapshot,
    linkedOwner: { source: basename(source), fingerprint: capture.owner },
  });
  return { status: 200, body: { state: 'linked' } };
}

function startConnection(directory, account) {
  const registration = verifiedRegistration(account);
  const child = spawn(process.execPath, [worker, '--account', basename(directory)], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITSY_TIMETABLE_EXPECTED_OWNER: registration ? timetableOwner(directory, registration) : '' },
  });
  jobs.set(directory, child);
  child.once('error', () => {});
  child.once('close', (code) => {
    void (async () => {
      try {
        if (code !== 0) {
          const record = await readTimetableState(directory);
          if (record?.state !== 'needs-sign-in') await writeTimetableState(directory, { ...record, state: 'unavailable' });
        }
      } finally {
        jobs.delete(directory);
      }
    })().catch(() => {});
  });
}
