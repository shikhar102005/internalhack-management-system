import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import express from 'express';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import whatsappWeb from 'whatsapp-web.js';

const { Client, LocalAuth, MessageAck, MessageMedia } = whatsappWeb;

const port = Number(process.env.PORT ?? 3001);
const secret = process.env.WHATSAPP_SENDER_SECRET?.trim();
const supabaseUrl = process.env.SUPABASE_URL;
const authDataPath = process.env.WWEBJS_DATA_PATH ?? '/data/.wwebjs_auth';
const groupConfigPath = process.env.HOSTEL_GROUPS_PATH ?? join(dirname(authDataPath), 'hostel-groups.json');
const groups = {
  cleaning: process.env.CLEANING_GROUP_ID ?? '',
  maintenance: process.env.MAINTENANCE_GROUP_ID ?? '',
};

if (!secret || secret.length < 32 || !supabaseUrl) {
  throw new Error('Set SUPABASE_URL and a WHATSAPP_SENDER_SECRET of at least 32 characters.');
}

try {
  const savedGroups = JSON.parse(await readFile(groupConfigPath, 'utf8'));
  for (const target of ['cleaning', 'maintenance']) {
    if (typeof savedGroups[target] === 'string') groups[target] = savedGroups[target];
  }
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

class SenderClient extends Client {
  async initWebVersionCache() {
    // WhatsApp's readiness checks must keep polling if Chromium stops painting.
    const page = this.pupPage;
    const waitForFunction = page.waitForFunction.bind(page);
    page.waitForFunction = (predicate, options, ...args) =>
      waitForFunction(predicate, { polling: 250, ...options }, ...args);
    const expose = page.exposeFunction.bind(page);
    const bindings = new Map();
    async function exposeBinding(name, handler) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await expose(name, handler);
        } catch (error) {
          // The same page may reinject WhatsApp after it navigates during pairing.
          if (error.message === `Failed to add page binding with name ${name}: window['${name}'] already exists!`) return;
          if (attempt >= 2 || !/target closed|session closed/i.test(error.message ?? '')) throw error;
          await new Promise(resolve => setTimeout(resolve, 250));
          if (await page.evaluate(key => typeof globalThis[key] === 'function', name).catch(() => false)) return;
        }
      }
    }
    page.exposeFunction = (name, handler) => {
      if (!bindings.has(name)) {
        bindings.set(name, exposeBinding(name, handler).catch(error => {
          bindings.delete(name);
          throw error;
        }));
      }
      return bindings.get(name);
    };
    const network = await page.createCDPSession();
    await network.send('Network.enable');
    await network.send('Network.setBlockedURLs', {
      urls: ['*.woff', '*.woff2', 'https://pps.whatsapp.net/*', 'https://*.pps.whatsapp.net/*'],
    });
    this.browserDiagnostics = network;
    return super.initWebVersionCache();
  }
}

const client = new SenderClient({
  authStrategy: new LocalAuth({
    dataPath: authDataPath,
  }),
  // Load the current WhatsApp Web app. The linked device is persisted separately by LocalAuth.
  webVersionCache: { type: 'none' },
  authTimeoutMs: 75_000,
  puppeteer: {
    headless: 'shell',
    protocolTimeout: 43_000,
    ...(process.env.PUPPETEER_EXECUTABLE_PATH
      ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }
      : {}),
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-gpu',
      '--renderer-process-limit=1',
      '--disk-cache-size=16777216',
      '--media-cache-size=8388608',
      '--js-flags=--optimize-for-size --max-old-space-size=416 --max-semi-space-size=4',
    ],
  },
});
let ready = false;
let authenticated = false;
let latestQr = '';
let groupConfigWrite = Promise.resolve();
let pairingInProgress = false;
let pairingRequestedAt = 0;
let pairingExpiry;
let readinessDeadline;
let stopping = false;
let sendInProgress = false;
let readinessProbeRunning = false;
let memoryCheckRunning = false;
let lastMemoryCheck = 0;
let lastMemoryReport = 0;
let activeBrowserRequests = 0;
let browserUnderPressure = false;
let highMemorySince = 0;
let lastPressureNotification = 0;
const recoveryMarker = join(dirname(authDataPath), '.sender-memory-recovery');
const cachedInvites = new Map();
const pendingInvites = new Map();
const pairingNonce = randomBytes(32).toString('hex');
const require = createRequire(import.meta.url);
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

function renderQrSvg(text) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.L);
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const cells = [];
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.isDark(r, c)) {
        cells.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1" fill="#000"/>`);
      }
    }
  }
  const size = count + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="220" height="220" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/>${cells.join('')}</svg>`;
}

const defaultInviteUrl = process.env.WHATSAPP_GROUP_INVITE_URL ?? '';

function extractInviteCode(inviteUrl) {
  const parsedInvite = new URL(inviteUrl);
  if (
    parsedInvite.origin !== 'https://chat.whatsapp.com' ||
    parsedInvite.username || parsedInvite.password ||
    !/^\/[A-Za-z0-9]+\/?$/.test(parsedInvite.pathname)
  ) {
    throw new Error('Invalid WhatsApp group invite URL');
  }
  return parsedInvite.pathname.split('/').filter(Boolean)[0];
}

async function joinAndSaveGroup(target, inviteCode) {
  const inviteInfo = await client.getInviteInfo(inviteCode);
  let groupId = inviteInfo?.id?._serialized;
  try {
    const acceptedId = await client.acceptInvite(inviteCode);
    if (typeof acceptedId === 'string' && acceptedId.endsWith('@g.us')) {
      groupId = acceptedId;
    }
  } catch {
    // Account may already be a participant; fall back to inviteInfo.id or chat lookup
    if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) {
      const chats = await client.getChats();
      const match = chats.find(
        (chat) => chat.isGroup && inviteInfo?.subject && chat.name === inviteInfo.subject
      );
      groupId = match?.id?._serialized;
    }
  }
  if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) {
    throw new Error('Could not resolve the WhatsApp group.');
  }

  const write = groupConfigWrite.then(async () => {
    const nextGroups = { ...groups, [target]: groupId };
    await mkdir(dirname(groupConfigPath), { recursive: true });
    const tempPath = `${groupConfigPath}.${process.pid}.tmp`;
    await writeFile(tempPath, JSON.stringify(nextGroups), { mode: 0o600 });
    await rename(tempPath, groupConfigPath);
    groups[target] = groupId;
    cachedInvites.clear();
  });
  groupConfigWrite = write.catch(() => {});
  await write;
  return groupId;
}

client.on('qr', (qr) => {
  latestQr = qr;
  console.info('Scan QR at http://localhost:' + port + '/qr');
});
function markSenderReady() {
  if (ready || stopping) return false;
  clearTimeout(readinessDeadline);
  ready = true;
  latestQr = '';
  console.info('WhatsApp sender is ready.');
  void disableIncomingMediaDownloads();
  return true;
}

async function disableIncomingMediaDownloads() {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => client.setAutoDownloadAudio(false)),
    Promise.resolve().then(() => client.setAutoDownloadDocuments(false)),
    Promise.resolve().then(() => client.setAutoDownloadPhotos(false)),
    Promise.resolve().then(() => client.setAutoDownloadVideos(false)),
  ]);
  console.info(JSON.stringify({
    message: 'WhatsApp incoming media settings applied',
    succeeded: results.filter(result => result.status === 'fulfilled').length,
  }));
}

client.on('ready', async () => {
  markSenderReady();
  if (defaultInviteUrl && (!groups.cleaning || !groups.maintenance)) {
    try {
      const inviteCode = extractInviteCode(defaultInviteUrl);
      for (const target of ['cleaning', 'maintenance']) {
        if (!groups[target]) {
          const groupId = await joinAndSaveGroup(target, inviteCode);
          console.info(`Linked ${target} target to WhatsApp group ${groupId}.`);
        }
      }
    } catch (err) {
      console.error('Failed to auto-join configured WHATSAPP_GROUP_INVITE_URL:', err?.message ?? err);
    }
  }
});
client.on('authenticated', () => {
  authenticated = true;
  latestQr = '';
  clearTimeout(pairingExpiry);
  pairingExpiry = undefined;
  clearTimeout(readinessDeadline);
  client.pupPage?.off('error', handleBrowserCrash).once('error', handleBrowserCrash);
  readinessDeadline = setTimeout(() => void restartBrowser('WhatsApp initialization timed out'), 240_000);
  console.info('WhatsApp account authenticated.');
});
client.on('auth_failure', () => {
  clearTimeout(readinessDeadline);
  ready = false;
  authenticated = false;
  latestQr = '';
  console.error('WhatsApp authentication failed; remove the persisted session and pair again.');
});
client.on('disconnected', () => {
  clearTimeout(readinessDeadline);
  ready = false;
  authenticated = false;
  latestQr = '';
  console.error('WhatsApp sender disconnected.');
});

function isAuthorized(candidate) {
  if (typeof candidate !== 'string') return false;
  const expected = Buffer.from(secret);
  const supplied = Buffer.from(candidate);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

function validateImageUrl(value) {
  if (typeof value !== 'string' || !supabaseUrl) return false;
  try {
    const url = new URL(value);
    const storageBase = new URL(supabaseUrl);
    return (
      url.protocol === 'https:' &&
      url.origin === storageBase.origin &&
      !url.username && !url.password &&
      url.pathname.startsWith('/storage/v1/object/sign/')
    );
  } catch {
    return false;
  }
}

async function getMaintenanceMedia(imageUrl) {
  const response = await fetch(imageUrl, { redirect: 'error', signal: AbortSignal.timeout(6_000) });
  const mime = response.headers.get('content-type')?.split(';', 1)[0];
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[mime];
  if (!response.ok || !response.body || !extension) {
    await response.body?.cancel();
    throw new Error('Invalid maintenance photo response.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 5 * 1024 * 1024) throw new Error('Maintenance photo exceeds 5 MB.');
    chunks.push(chunk);
  }
  if (!size) throw new Error('Maintenance photo is empty.');
  return new MessageMedia(mime, Buffer.concat(chunks, size).toString('base64'), `maintenance.${extension}`);
}

const mib = 1024 * 1024;

async function releaseBrowserMemory({ beforeSend = false } = {}) {
  if (!client.browserDiagnostics || memoryCheckRunning) return;
  const now = Date.now();
  if (!beforeSend && now - lastMemoryCheck < 15_000) return;
  if (!beforeSend) lastMemoryCheck = now;
  memoryCheckRunning = true;
  try {
    await checkBrowserMemory(now, beforeSend);
  } finally {
    memoryCheckRunning = false;
  }
}

async function checkBrowserMemory(now, beforeSend) {
  const [used, limit] = await Promise.all([
    readFile('/sys/fs/cgroup/memory.current', 'utf8'),
    readFile('/sys/fs/cgroup/memory.max', 'utf8'),
  ]).catch(() => []);
  if (used === undefined) return;
  const current = Number(used);
  const ceiling = Number.isFinite(Number(limit)) ? Number(limit) : 1024 * mib;
  browserUnderPressure = current >= ceiling * 0.78;
  if (!beforeSend) {
    highMemorySince = current < ceiling * 0.88 ? 0 : highMemorySince || now;
    if (highMemorySince && now - highMemorySince >= 15_000 && await recoverFromMemoryPressure(now)) return;
  }
  if (current >= ceiling * 0.48 && now - lastPressureNotification >= 60_000) {
    lastPressureNotification = now;
    await client.browserDiagnostics.send('Memory.simulatePressureNotification', {
      level: current >= ceiling * 0.72 ? 'critical' : 'moderate',
    });
  }

  if (!beforeSend && now - lastMemoryReport >= 5 * 60_000) {
    const stats = await readFile('/sys/fs/cgroup/memory.stat', 'utf8');
    const fields = Object.fromEntries(stats.trim().split('\n').map(row => row.split(' ')));
    const heap = await client.browserDiagnostics.send('Runtime.getHeapUsage');
    lastMemoryReport = now;
    console.info(JSON.stringify({
      message: 'WhatsApp sender memory',
      totalMiB: Math.round(current / mib),
      anonymousMiB: Math.round(Number(fields.anon) / mib),
      fileMiB: Math.round(Number(fields.file) / mib),
      inactiveFileMiB: Math.round(Number(fields.inactive_file) / mib),
      nodeRssMiB: Math.round(process.memoryUsage.rss() / mib),
      pageHeapMiB: Math.round(heap.usedSize / mib),
    }));
  }
}

async function recoverFromMemoryPressure(now) {
  if (!ready || !authenticated || stopping || activeBrowserRequests || sendInProgress) return false;
  const lastRecovery = Number(await readFile(recoveryMarker, 'utf8').catch(() => '0'));
  if (now - lastRecovery < 10 * 60_000 ||
      !ready || !authenticated || stopping || activeBrowserRequests || sendInProgress) return false;
  // Stop accepting browser work before closing the profile so Chromium can flush its session.
  ready = false;
  try {
    await writeFile(recoveryMarker, String(now), { mode: 0o600 });
  } catch {
    if (authenticated && !stopping) ready = true;
    return false;
  }
  await restartBrowser('Sustained Chromium memory pressure');
  return true;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.get('/health', (_request, response) => response.json({ status: 'ok' }));

function withBrowserCapacity(handler) {
  return async (request, response, next) => {
    if (!isAuthorized(request.get('x-secret'))) return response.status(401).json({ error: 'Unauthorized' });
    if (activeBrowserRequests >= (browserUnderPressure ? 1 : 2)) {
      return response.set('Retry-After', '5').status(503).json({ status: 'deferred', error: 'WhatsApp sender is busy' });
    }
    activeBrowserRequests++;
    try {
      return await handler(request, response);
    } catch (error) {
      next(error);
    } finally {
      activeBrowserRequests--;
    }
  };
}

function requirePairingAuthorization(request, response, next) {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-frame-options', 'DENY');
  response.setHeader('referrer-policy', 'no-referrer');
  const authorization = request.get('authorization') ?? '';
  const credentials = authorization.startsWith('Basic ')
    ? Buffer.from(authorization.slice(6), 'base64').toString('utf8')
    : '';
  if (!credentials.startsWith('pairing:') || !isAuthorized(credentials.slice('pairing:'.length))) {
    response.setHeader('www-authenticate', 'Basic realm="WhatsApp pairing"');
    return response.status(401).send('Pairing authentication required.');
  }
  next();
}

app.get('/qr', requirePairingAuthorization, (_request, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8');
  if (ready) {
    return response.send(
      '<!doctype html><html><body style="font-family:sans-serif;background:#111;color:#67f5ae;display:grid;place-items:center;min-height:100vh;margin:0"><div style="text-align:center"><h2>WhatsApp Connected & Ready</h2><p style="color:#ccc">You can close this tab and send hostel messages.</p></div></body></html>'
    );
  }
  if (!latestQr) {
    return response.send(
      '<!doctype html><html><head><meta http-equiv="refresh" content="2"></head><body style="font-family:sans-serif;background:#111;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0"><p>Generating QR code...</p></body></html>'
    );
  }
  return response.send(
    `<!doctype html><html><head><meta http-equiv="refresh" content="5"></head><body style="font-family:sans-serif;background:#111;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0"><div style="text-align:center"><h3 style="margin:0 0 12px">Scan with WhatsApp</h3>${renderQrSvg(latestQr)}<p style="color:#aaa;font-size:12px">Linked Devices &rarr; Link a Device (auto-refreshes)</p></div></body></html>`
  );
});

function renderPhonePairing({ code, message } = {}) {
  const form = `<form method="post">
    <input type="hidden" name="nonce" value="${pairingNonce}">
    <label for="pair-phone">WhatsApp number with country code</label>
    <input type="tel" id="pair-phone" name="phone" autocomplete="tel" placeholder="+91 98765 43210" maxlength="24" required>
    <button type="submit">Get linking code</button>
  </form>`;
  const content = ready
    ? '<h1>WhatsApp connected</h1><p>The production sender has finished linking.</p>'
    : code
      ? `<h1>Enter this code in WhatsApp</h1><p><strong class="code">${code}</strong></p>
        <p>On your phone, go to <b>Linked Devices → Link a Device → Link with phone number instead</b>. Enter the code within three minutes.</p>
        <p><a href="">Check connection or request another code</a></p>`
      : `<h1>Link WhatsApp with your phone number</h1>
        <p>This links the account you enter to the production hostel notification sender.</p>
        ${message ? `<p role="alert">${message}</p>` : ''}${form}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>VITSY WhatsApp pairing</title>
  <style>body{margin:0;background:#101814;color:#f0f7f3;font:1rem/1.5 system-ui,sans-serif}main{max-width:32rem;margin:auto;padding:2rem 1.25rem}form{display:grid;gap:.75rem}input,button{font:inherit;padding:.7rem .85rem;border-radius:.35rem}button{background:#a5ebbd;color:#10261a;font-weight:700;border:0;cursor:pointer}a{color:#a5ebbd}.code{font:700 2rem/1.4 monospace;letter-spacing:.12em}</style></head><body><main>${content}</main></body></html>`;
}

app.get('/pair', requirePairingAuthorization, (_request, response) => {
  response.type('html').send(renderPhonePairing());
});

async function requestPhonePairing(value) {
  if (ready) return { status: 200, device: { state: 'ready' } };
  if (authenticated) {
    return { status: 200, device: { state: 'connecting' } };
  }
  const phone = typeof value === 'string' ? value.trim().replace(/[\s()-]/g, '') : '';
  if (!/^\+?[1-9]\d{7,14}$/.test(phone) || (!phone.startsWith('+') && phone.length === 10)) {
    return { status: 400, message: 'Enter the full phone number with its country code.' };
  }
  if (!latestQr) {
    return { status: 503, message: 'The sender is still starting. Try again in a moment.' };
  }
  if (pairingInProgress || Date.now() - pairingRequestedAt < 30_000) {
    return { status: 429, message: 'Wait 30 seconds before requesting another code.' };
  }

  pairingInProgress = true;
  pairingRequestedAt = Date.now();
  clearTimeout(pairingExpiry);
  pairingExpiry = undefined;
  try {
    const code = await client.requestPairingCode(phone.replace(/^\+/, ''), false, 600_000);
    if (ready || authenticated) return { status: 200, device: { state: ready ? 'ready' : 'connecting' } };
    if (typeof code !== 'string' || !/^[A-Z0-9]{8}$/.test(code)) {
      throw new Error('WhatsApp did not return a linking code.');
    }
    pairingExpiry = setTimeout(() => {
      pairingExpiry = undefined;
      if (!ready && !authenticated) void client.cancelPairingCode().catch(() => {});
    }, 180_000);
    return { status: 200, device: { state: 'code', code } };
  } catch {
    if (!ready && !authenticated) void client.cancelPairingCode().catch(() => {});
    return { status: 502, message: 'WhatsApp could not issue a code. Check the number and try again.' };
  } finally {
    pairingInProgress = false;
  }
}

app.post('/pair', requirePairingAuthorization, express.urlencoded({ limit: '1kb', extended: false }), async (request, response) => {
  response.type('html');
  if (request.body?.nonce !== pairingNonce) {
    return response.status(400).send(renderPhonePairing({ message: 'Reload this page before requesting a code.' }));
  }
  const { status, device, message } = await requestPhonePairing(request.body?.phone);
  const code = device?.code;
  return response.status(device?.state === 'connecting' ? 409 : status).send(renderPhonePairing({
    code: code && `${code.slice(0, 4)}-${code.slice(4)}`,
    message: device?.state === 'connecting' ? 'WhatsApp is finishing the connection. Reload this page in a moment.' : message,
  }));
});

function requireDevicePairingSecret(request, response, next) {
  response.set('cache-control', 'private, no-store');
  if (!isAuthorized(request.get('x-secret'))) return response.status(401).json({ error: 'Unauthorized' });
  next();
}

app.get('/device-pairing', requireDevicePairingSecret, (_request, response) => {
  if (ready) return response.json({ state: 'ready' });
  if (authenticated) return response.json({ state: 'connecting' });
  if (pairingInProgress || pairingExpiry) return response.json({ state: 'code_pending' });
  if (!latestQr) return response.json({ state: 'waiting' });
  return response.json({ state: 'qr', image: Buffer.from(renderQrSvg(latestQr)).toString('base64') });
});

app.post('/device-pairing', requireDevicePairingSecret, async (request, response) => {
  const { status, device, message } = await requestPhonePairing(request.body?.phone);
  return response.status(status).json(device ?? { error: message });
});

app.get('/groups/status', (request, response) => {
  if (!isAuthorized(request.get('x-secret'))) {
    return response.status(401).json({ error: 'Unauthorized' });
  }
  return response.set('cache-control', 'no-store').json({
    ready,
    deliveryReceipts: true,
    cleaningConfigured: Boolean(groups.cleaning),
    maintenanceConfigured: Boolean(groups.maintenance),
  });
});

app.get('/groups/:target/invite', withBrowserCapacity(async (request, response) => {
  const { target } = request.params;
  if (target !== 'cleaning' && target !== 'maintenance') {
    return response.status(400).json({ error: 'Invalid group target' });
  }
  const groupId = groups[target];
  if (!ready || !groupId) return response.status(503).json({ error: 'WhatsApp group is unavailable' });
  response.set('cache-control', 'no-store');

  let pending = pendingInvites.get(groupId);
  const cached = cachedInvites.get(groupId);
  if (cached && cached.expiresAt > Date.now()) return response.json({ inviteCode: cached.code });
  if (!pending) {
    if (pendingInvites.size >= 2) return response.status(503).json({ error: 'Invite lookup is busy' });
    pending = (async () => {
      const chat = await client.getChatById(groupId);
      if (!chat?.isGroup) return null;
      const code = await chat.getInviteCode();
      if (typeof code !== 'string' || !/^[A-Za-z0-9]{8,128}$/.test(code)) return null;
      cachedInvites.set(groupId, { code, expiresAt: Date.now() + 60_000 });
      return code;
    })().finally(() => pendingInvites.delete(groupId));
    pendingInvites.set(groupId, pending);
  }

  try {
    const inviteCode = await pending;
    if (inviteCode) return response.json({ inviteCode });
    return response.status(403).json({ error: 'No invite code is available for this group' });
  } catch (error) {
    const permissionDenied = /(?:403|forbidden|permission|admin)/i.test(error?.message ?? '');
    return response.status(permissionDenied ? 403 : 503).json({ error: 'Unable to retrieve a group invite' });
  }
}));

app.post('/groups/:target/invite', withBrowserCapacity(async (request, response) => {

  const { target } = request.params;
  const { inviteUrl } = request.body ?? {};
  if (
    (target !== 'cleaning' && target !== 'maintenance') ||
    typeof inviteUrl !== 'string'
  ) {
    return response.status(400).json({ error: 'Invalid group setup payload' });
  }

  let inviteCode;
  try {
    inviteCode = extractInviteCode(inviteUrl);
  } catch {
    return response.status(400).json({ error: 'Upload a valid WhatsApp group invite QR' });
  }

  if (!ready) {
    return response.status(503).json({ error: 'WhatsApp sender is not ready' });
  }

  try {
    await joinAndSaveGroup(target, inviteCode);
    return response.status(200).json({ status: 'configured', target });
  } catch {
    return response.status(502).json({ error: 'Unable to join and configure that WhatsApp group' });
  }
}));

app.post('/groups/:target/check-member', withBrowserCapacity(async (request, response) => {

  const { target } = request.params;
  const { phone } = request.body ?? {};
  if ((target !== 'cleaning' && target !== 'maintenance') || typeof phone !== 'string') {
    return response.status(400).json({ error: 'Invalid member check payload' });
  }
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!/^\+?[\d() .-]+$/.test(trimmed) || !/^\d{8,15}$/.test(digits)) {
    return response.status(400).json({ error: 'Invalid phone number' });
  }
  if (!ready) {
    return response.status(503).json({ error: 'WhatsApp sender is not ready' });
  }
  const groupId = groups[target];
  if (!groupId) {
    return response.status(503).json({ error: 'WhatsApp destination group has not been configured' });
  }

  try {
    const chat = await client.getChatById(groupId);
    const participants = Array.isArray(chat.participants) ? chat.participants : [];
    const phoneId = `${digits.length === 10 && !trimmed.startsWith('+') ? '91' + digits : digits}@c.us`;
    const participantIds = new Set(participants.map(participant => participant?.id?._serialized));
    let inGroup = participantIds.has(phoneId);
    if (!inGroup && participants.some(participant => participant?.id?.server === 'lid')) {
      const [contact] = await client.getContactLidAndPhone([phoneId]);
      inGroup = Boolean(contact?.lid && participantIds.has(contact.lid));
    }
    return response.status(200).json({ inGroup });
  } catch {
    return response.status(502).json({ error: 'Unable to verify WhatsApp group membership' });
  }
}));

app.post('/send', withBrowserCapacity(async (request, response) => {

  const { target, text, imageUrl } = request.body ?? {};
  if (target !== 'cleaning' && target !== 'maintenance') {
    return response.status(400).json({ error: 'Invalid notification target' });
  }
  const groupId = groups[target];
  if (!groupId) {
    return response.status(503).json({ error: 'WhatsApp destination group has not been configured' });
  }
  if (typeof text !== 'string' || !text.trim() || text.length > 2000) {
    return response.status(400).json({ error: 'Invalid notification payload' });
  }
  if (imageUrl !== undefined && !validateImageUrl(imageUrl)) {
    return response.status(400).json({ error: 'Image URL must be a signed Supabase Storage URL' });
  }
  if (!ready) {
    return response.status(503).json({ status: 'deferred', error: 'WhatsApp sender is not ready' });
  }

  if (sendInProgress) {
    return response.status(503).json({ status: 'deferred', error: 'WhatsApp sender is processing another notification' });
  }
  sendInProgress = true;
  let stage = 'whatsapp';
  try {
    await releaseBrowserMemory({ beforeSend: true }).catch(() => undefined);
    stage = imageUrl ? 'photo-download' : 'whatsapp';
    const content = imageUrl ? await getMaintenanceMedia(imageUrl) : text;
    stage = imageUrl ? 'photo-send' : 'whatsapp';
    const message = await client.sendMessage(groupId, content, {
      ...(imageUrl ? { caption: text } : {}),
      waitUntilMsgSent: true,
    });
    const messageId = message?.id?._serialized ?? message?.id?.$1;
    if (!messageId) throw new Error('WhatsApp did not return a message reference');
    if (message.ack === MessageAck.ACK_ERROR) {
      return response.status(422).json({ status: 'failed', error: 'WhatsApp rejected the message.' });
    }
    return response.status(202).json({
      messageId,
      status: message.ack >= MessageAck.ACK_DEVICE ? 'confirmed' : 'awaiting_confirmation',
    });
  } catch {
    console.error(`WhatsApp message delivery failed during ${stage}.`);
    return response.status(502).json({
      status: stage === 'photo-download' ? 'retryable' : 'unconfirmed',
      error: 'WhatsApp message delivery failed',
    });
  } finally {
    sendInProgress = false;
  }
}));

app.post('/delivery-status', withBrowserCapacity(async (request, response) => {
  const { target, messageId } = request.body ?? {};
  if ((target !== 'cleaning' && target !== 'maintenance') || typeof messageId !== 'string' ||
      !/^[a-zA-Z0-9_.:@-]{1,240}$/.test(messageId)) {
    return response.status(400).json({ error: 'Invalid message reference' });
  }
  if (!ready || !groups[target]) return response.status(503).json({ error: 'WhatsApp sender unavailable' });
  try {
    const message = await client.getMessageById(messageId);
    const destination = message?.to ?? message?.id?.remote;
    if (!message?.fromMe || destination !== groups[target]) {
      return response.status(200).json({ status: 'awaiting_confirmation' });
    }
    if (message.ack === MessageAck.ACK_ERROR) return response.json({ status: 'failed' });
    return response.json({ status: message.ack >= MessageAck.ACK_DEVICE ? 'confirmed' : 'awaiting_confirmation' });
  } catch {
    return response.status(503).json({ error: 'WhatsApp confirmation unavailable' });
  }
}));

const server = app.listen(port, () => {
  console.info(`WhatsApp sender listening on port ${port}.`);
  console.info(JSON.stringify({
    message: 'WhatsApp group configuration loaded',
    cleaningConfigured: Boolean(groups.cleaning),
    maintenanceConfigured: Boolean(groups.maintenance),
  }));
});

async function shutdown(exitCode) {
  if (stopping) return;
  stopping = true;
  ready = false;
  server.close();
  const deadline = setTimeout(() => process.exit(exitCode), 15_000);
  try {
    await client.destroy();
  } finally {
    clearTimeout(deadline);
    process.exit(exitCode);
  }
}

async function restartBrowser(reason) {
  if (stopping) return;
  console.error(`${reason}. Restarting the sender with its saved session.`);
  await shutdown(1);
}

function handleBrowserCrash() {
  void restartBrowser('Chromium page crashed');
}

async function checkBrowser() {
  if (stopping || sendInProgress) return;
  if (!ready) {
    if (!authenticated || !client.info?.wid || readinessProbeRunning) return;
    const destination = groups.cleaning || groups.maintenance;
    if (!destination) return;
    readinessProbeRunning = true;
    try {
      if (await client.getState() === 'CONNECTED' && (await client.getChatById(destination))?.isGroup && authenticated) {
        markSenderReady();
      }
    } catch {
      // The browser may still be loading the authenticated chat state.
    } finally {
      readinessProbeRunning = false;
    }
    return;
  }
  let timeout;
  try {
    await Promise.race([
      client.getState(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Chromium health check timed out')), 8_000);
      }),
    ]);
    if (!sendInProgress) void releaseBrowserMemory().catch(() => undefined);
  } catch {
    await restartBrowser('Chromium stopped responding');
  } finally {
    clearTimeout(timeout);
  }
}

setInterval(() => void checkBrowser(), 20_000).unref();
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

void client.initialize().catch((error) => {
  const kind = error instanceof Error ? error.name : 'UnknownError';
  const detail = error === 'auth timeout' || (error instanceof Error && /Navigation timeout|ProtocolError|timeout/i.test(error.message))
    ? ' (browser timed out)' : '';
  return restartBrowser(`Chromium initialization failed: ${kind}${detail}`);
});
