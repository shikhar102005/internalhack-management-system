import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import qrcode from 'qrcode-terminal';
import { Client, LocalAuth, MessageMedia } from 'whatsapp-web.js';

const port = Number(process.env.PORT ?? 3001);
const secret = process.env.WHATSAPP_SENDER_SECRET;
const supabaseUrl = process.env.SUPABASE_URL;
const authDataPath = process.env.WWEBJS_DATA_PATH ?? '/data/.wwebjs_auth';
const groupConfigPath = process.env.HOSTEL_GROUPS_PATH ?? join(dirname(authDataPath), 'hostel-groups.json');
const groups = {
  cleaning: process.env.CLEANING_GROUP_ID ?? '',
  maintenance: process.env.MAINTENANCE_GROUP_ID ?? '',
};

if (!secret || !supabaseUrl) {
  throw new Error('Set WHATSAPP_SENDER_SECRET and SUPABASE_URL.');
}

try {
  const savedGroups = JSON.parse(await readFile(groupConfigPath, 'utf8'));
  for (const target of ['cleaning', 'maintenance']) {
    if (typeof savedGroups[target] === 'string') groups[target] = savedGroups[target];
  }
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const client = new Client({
  authStrategy: new LocalAuth({
    dataPath: authDataPath,
  }),
  puppeteer: { args: ['--no-sandbox', '--disable-setuid-sandbox'] },
});
let ready = false;

client.on('qr', (qr) => {
  console.info('Scan this QR code to connect the dedicated WhatsApp account:');
  qrcode.generate(qr, { small: true });
});
client.on('ready', () => {
  ready = true;
  console.info('WhatsApp sender is ready.');
});
client.on('authenticated', () => console.info('WhatsApp account authenticated.'));
client.on('auth_failure', () => {
  ready = false;
  console.error('WhatsApp authentication failed; remove the persisted session and pair again.');
});
client.on('disconnected', () => {
  ready = false;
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
      url.pathname.startsWith('/storage/v1/object/sign/')
    );
  } catch {
    return false;
  }
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));

app.post('/groups/:target/invite', async (request, response) => {
  if (!isAuthorized(request.get('x-secret'))) {
    return response.status(401).json({ error: 'Unauthorized' });
  }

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
    const parsedInvite = new URL(inviteUrl);
    if (
      parsedInvite.protocol !== 'https:' ||
      parsedInvite.hostname !== 'chat.whatsapp.com' ||
      parsedInvite.pathname.split('/').filter(Boolean).length !== 1
    ) {
      return response.status(400).json({ error: 'Upload a valid WhatsApp group invite QR' });
    }
    inviteCode = parsedInvite.pathname.split('/').filter(Boolean)[0];
  } catch {
    return response.status(400).json({ error: 'Upload a valid WhatsApp group invite QR' });
  }

  if (!ready) {
    return response.status(503).json({ error: 'WhatsApp sender is not ready' });
  }

  try {
    await client.getInviteInfo(inviteCode);
    const groupId = await client.acceptInvite(inviteCode);
    if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) {
      throw new Error('Could not resolve the WhatsApp group.');
    }

    groups[target] = groupId;
    await mkdir(dirname(groupConfigPath), { recursive: true });
    const tempPath = `${groupConfigPath}.${process.pid}.tmp`;
    await writeFile(tempPath, JSON.stringify(groups), { mode: 0o600 });
    await rename(tempPath, groupConfigPath);
    return response.status(200).json({ status: 'configured', target });
  } catch {
    return response.status(502).json({ error: 'Unable to join and configure that WhatsApp group' });
  }
});

app.post('/send', async (request, response) => {
  if (!isAuthorized(request.get('x-secret'))) {
    return response.status(401).json({ error: 'Unauthorized' });
  }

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
    return response.status(503).json({ error: 'WhatsApp sender is not ready' });
  }

  try {
    if (imageUrl) {
      const media = await MessageMedia.fromUrl(imageUrl, { unsafeMime: true });
      await client.sendMessage(groupId, media, { caption: text });
    } else {
      await client.sendMessage(groupId, text);
    }
    return response.status(202).json({ status: 'sent' });
  } catch {
    console.error('WhatsApp message delivery failed.');
    return response.status(502).json({ error: 'WhatsApp message delivery failed' });
  }
});

const server = app.listen(port, '0.0.0.0', () => {
  console.info(`WhatsApp sender listening on port ${port}.`);
});

async function shutdown() {
  server.close();
  await client.destroy();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

void client.initialize();
