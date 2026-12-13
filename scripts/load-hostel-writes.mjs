import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { SignJWT } from 'jose';

const database = new URL(process.env.DATABASE_URL ?? 'postgresql://localhost/not-configured');
assert(process.env.DATABASE_URL && ['localhost', '127.0.0.1', '[::1]'].includes(database.hostname),
  'Set DATABASE_URL to an isolated, migrated PostgreSQL instance on loopback.');
if (process.argv[2] === '--serve') {
  await serveBenchmarkApi();
} else {
  await runBenchmark();
}

async function serveBenchmarkApi() {
  const { buildApp } = await import('../src/app.ts');
  const { disconnectPrisma } = await import('../src/lib/prisma.ts');
  const app = await buildApp({ logger: false, startHostelWorker: false });
  const endpoint = await app.listen({ host: '127.0.0.1', port: 0 });
  let peakRss = process.memoryUsage.rss();
  const sample = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage.rss()); }, 250);
  process.once('message', () => {
    process.send({ peakApiRssMiB: Math.round(Math.max(peakRss, process.memoryUsage.rss()) / 1024 / 1024) });
  });
  process.send({ endpoint });
  await once(process, 'disconnect');
  clearInterval(sample);
  await app.close();
  await disconnectPrisma();
}

async function runBenchmark() {
  const writes = Number(process.argv[2] ?? 40_000);
  const concurrency = Number(process.argv[3] ?? 32);
  assert(Number.isInteger(writes) && writes > 0 && writes <= 100_000);
  assert(Number.isInteger(concurrency) && concurrency > 0 && concurrency <= 100);

  const runId = randomUUID();
  const syntheticSecret = new TextEncoder().encode(randomUUID());
  process.env.NODE_ENV = 'test';
  process.env.SUPABASE_URL = 'https://benchmark.example';
  process.env.SUPABASE_JWT_SECRET = new TextDecoder().decode(syntheticSecret);
  process.env.WHATSAPP_SENDER_SECRET = randomUUID();
  delete process.env.DEV_AUTH_BYPASS;

  let senderProbes = 0;
  const sender = createServer((request, response) => {
    senderProbes += 1;
    request.resume();
    response.writeHead(503, { 'Content-Type': 'application/json' });
    response.end('{"error":"Sender disconnected"}');
  });
  await new Promise(resolve => sender.listen(0, '127.0.0.1', resolve));
  process.env.WHATSAPP_SENDER_URL = 'http://127.0.0.1:' + sender.address().port;
  const { getPrisma, disconnectPrisma } = await import('../src/lib/prisma.ts');
  const prisma = getPrisma();
  const userCount = Math.ceil(writes / 10);
  const latencies = [];
  const statuses = {};
  let next = 0;
  let responseBytes = 0;
  let api;

  try {
    const users = await prisma.userProfile.createManyAndReturn({
      data: Array.from({ length: userCount }, (_, index) => ({
        supabaseUserId: runId + '-' + index,
        vitEmail: runId + '-' + index + '@vitstudent.ac.in',
        fullName: 'Load test student',
        hostelBlock: 'Test Block',
        roomNumber: '101',
        phone: '+919000000001',
      })),
      select: { supabaseUserId: true, vitEmail: true },
    });
    const tokens = await Promise.all(users.map(user => new SignJWT({ email: user.vitEmail })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.supabaseUserId)
      .setIssuer(process.env.SUPABASE_URL + '/auth/v1')
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(syntheticSecret)));
    api = fork(fileURLToPath(import.meta.url), ['--serve'], { env: { ...process.env, NODE_ENV: 'production' } });
    const getMessage = () => Promise.race([
      once(api, 'message').then(([message]) => message),
      once(api, 'exit').then(() => { throw new Error('The benchmark API exited early.'); }),
    ]);
    const { endpoint } = await getMessage();
    const started = performance.now();

    async function client() {
      for (;;) {
        const index = next++;
        if (index >= writes) break;
        const start = performance.now();
        const maintenance = index % 2 === 1;
        const path = maintenance ? 'maintenance' : 'cleaning';
        const body = maintenance ? { category: 'ELECTRICAL', description: 'Synthetic write' } : {};
        const url = endpoint + '/api/v1/hostel/' + path;
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + tokens[index % userCount],
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ...body, requestId: randomUUID() }),
            signal: AbortSignal.timeout(15_000),
          });
          statuses[response.status] = (statuses[response.status] ?? 0) + 1;
          responseBytes += (await response.arrayBuffer()).byteLength;
        } catch {
          statuses.networkError = (statuses.networkError ?? 0) + 1;
        }
        latencies.push(performance.now() - start);
      }
    }

    await Promise.all(Array.from({ length: concurrency }, client));
    const elapsed = (performance.now() - started) / 1_000;
    latencies.sort((a, b) => a - b);
    const percentile = fraction => Math.round(latencies[Math.ceil(latencies.length * fraction) - 1]);
    const owner = { supabaseUserId: { startsWith: runId + '-' } };
    const tickets = await prisma.hostelRequest.count({ where: { user: owner } });
    const jobs = await prisma.notificationOutbox.count({ where: { hostelRequest: { user: owner } } });
    const report = getMessage();
    api.send('measure');
    const { peakApiRssMiB } = await report;
    console.info(JSON.stringify({
      writes, concurrency, elapsedSeconds: Number(elapsed.toFixed(2)), writesPerSecond: Math.round(writes / elapsed),
      statuses, tickets, jobs, senderProbes, responseBytes,
      p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
      peakApiRssMiB,
    }, null, 2));
    assert.equal(statuses[201], writes, 'Every write should receive 201');
    assert.equal(tickets, writes, 'Each write should persist one ticket');
    assert.equal(jobs, writes, 'Each ticket should persist one outbox job');
  } finally {
    if (api?.connected) {
      const closed = once(api, 'exit');
      api.disconnect();
      await closed;
    }
    await prisma.userProfile.deleteMany({ where: { supabaseUserId: { startsWith: runId + '-' } } });
    await disconnectPrisma();
    await new Promise(resolve => sender.close(resolve));
  }
}
