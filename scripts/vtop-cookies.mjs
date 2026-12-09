import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { vtopStateDir } from './vtop-state.mjs';

const isWindows = process.platform === 'win32';

function withWindowsProtection(input, operation) {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    '$inputBytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
    `$result = [Security.Cryptography.ProtectedData]::${operation}($inputBytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('; ');
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true, timeout: 10_000,
    }, (error, value) => {
      if (error) reject(new Error('Windows could not access the VTOP session store'));
      else resolve(value.trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function isVtopCookie(cookie) {
  return typeof cookie.domain === 'string' && cookie.domain.replace(/^\./, '') === 'vtop.vit.ac.in';
}

export async function restoreVtopCookies(context, directory = vtopStateDir) {
  if (!isWindows) return;
  let encrypted;
  try {
    encrypted = await readFile(join(directory, 'session.dpapi'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const decoded = await withWindowsProtection(encrypted, 'Unprotect');
  const cookies = JSON.parse(Buffer.from(decoded, 'base64').toString('utf8')).filter(isVtopCookie);
  const now = Date.now() / 1000;
  await context.addCookies(cookies.filter(({ expires }) => expires === -1 || expires > now));
}

export async function saveVtopCookies(context, portal, directory = vtopStateDir) {
  if (!isWindows) return;
  const cookies = (await context.cookies(portal)).filter(isVtopCookie);
  if (!cookies.length) return;
  const input = Buffer.from(JSON.stringify(cookies), 'utf8').toString('base64');
  const encrypted = await withWindowsProtection(input, 'Protect');
  const temporary = join(directory, `session-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, join(directory, 'session.dpapi'));
  } finally {
    await rm(temporary, { force: true });
  }
}
