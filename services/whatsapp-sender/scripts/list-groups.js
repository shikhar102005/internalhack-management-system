import qrcode from 'qrcode-terminal';
import { Client, LocalAuth } from 'whatsapp-web.js';

const client = new Client({
  authStrategy: new LocalAuth({
    dataPath: process.env.WWEBJS_DATA_PATH ?? '/data/.wwebjs_auth',
  }),
  puppeteer: { args: ['--no-sandbox', '--disable-setuid-sandbox'] },
});

client.on('qr', (qr) => {
  console.info('Scan this QR code with the dedicated WhatsApp account:');
  qrcode.generate(qr, { small: true });
});

client.on('ready', async () => {
  const chats = await client.getChats();
  for (const chat of chats.filter((entry) => entry.isGroup)) {
    console.info(`${chat.name}\t${chat.id._serialized}`);
  }
  await client.destroy();
});

client.on('auth_failure', () => {
  console.error('WhatsApp authentication failed.');
  process.exitCode = 1;
});

void client.initialize();
