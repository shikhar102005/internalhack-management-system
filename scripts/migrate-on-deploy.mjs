import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';

async function migrationHistoryMatches() {
  const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!connectionString) return false;

  const directory = new URL('../prisma/migrations/', import.meta.url);
  const entries = (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory());
  const expected = new Map(await Promise.all(entries.map(async ({ name }) => {
    const sql = await readFile(new URL(`${encodeURIComponent(name)}/migration.sql`, directory), 'utf8');
    const lf = sql.replaceAll('\r\n', '\n');
    const checksums = [lf, lf.replaceAll('\n', '\r\n')]
      .map(content => createHash('sha256').update(content).digest('hex'));
    return [name, checksums];
  })));
  if (!expected.size) return false;

  const schema = new URL(connectionString).searchParams.get('schema') ?? 'public';
  const quotedSchema = '"' + schema.replaceAll('"', '""') + '"';
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000, query_timeout: 5_000 });
  try {
    await client.connect();
    const { rows } = await client.query(
      `SELECT migration_name, checksum, finished_at
       FROM ${quotedSchema}."_prisma_migrations"
       WHERE rolled_back_at IS NULL`,
    );
    if (rows.length !== expected.size) return false;
    for (const row of rows) {
      if (!row.finished_at || !expected.get(row.migration_name)?.includes(row.checksum)) return false;
      expected.delete(row.migration_name);
    }
    return expected.size === 0;
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (await migrationHistoryMatches().catch(() => false)) {
  console.info('All bundled Prisma migrations are already applied.');
} else {
  const result = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    stdio: 'inherit',
  });
  process.exitCode = result.status ?? 1;
}
