import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { env } from '../config/env.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveWebDistDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'web', 'dist'),
    path.resolve(import.meta.dirname, '..', '..', 'web', 'dist'),
    path.resolve(import.meta.dirname, '..', '..', '..', 'web', 'dist'),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

function isApiOrSystemPath(pathname: string): boolean {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/health' ||
    pathname === '/database-health' ||
    pathname === '/docs' ||
    pathname.startsWith('/docs/')
  );
}

/**
 * Serves the compiled Vite frontend bundle (`web/dist`) and embedded `/campus-map/`
 * assets via Fastify's not-found handler so all API, Swagger, and backend routes always take precedence.
 */
export function registerStaticWeb(app: FastifyInstance): void {
  if (env.NODE_ENV === 'test') return;
  const distDir = resolveWebDistDir();
  if (!distDir) return;

  app.setNotFoundHandler(async (request, reply) => {
    const rawUrl = request.url.split('?')[0] ?? '/';
    const notFoundBody = {
      error: {
        code: 'NOT_FOUND',
        message: `Route ${request.method}:${rawUrl} not found`,
      },
    };

    if ((request.method !== 'GET' && request.method !== 'HEAD') || isApiOrSystemPath(rawUrl)) {
      return reply.code(404).send(notFoundBody);
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawUrl);
    } catch {
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'Invalid URL path' } });
    }

    let relativePath = decodedPath.replace(/^\/+/, '');
    if (!relativePath || relativePath === 'campus-map' || relativePath === 'campus-map/') {
      relativePath = relativePath.startsWith('campus-map') ? 'campus-map/index.html' : 'index.html';
    }

    const segments = relativePath.split('/').filter(Boolean);
    if (segments.some((seg) => seg.startsWith('.'))) {
      return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Forbidden path' } });
    }

    const candidate = path.resolve(distDir, relativePath);
    const rel = path.relative(distDir, candidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Forbidden path' } });
    }

    const ext = path.extname(candidate).toLowerCase();
    const serveFile = async (filePath: string) => {
      const content = await fs.readFile(filePath);
      const fileExt = path.extname(filePath).toLowerCase();
      reply.header('Content-Type', MIME_TYPES[fileExt] ?? 'application/octet-stream');
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (fileExt === '.html') {
        reply.header('Cache-Control', 'no-cache');
      }
      return reply.code(200).send(request.method === 'HEAD' ? undefined : content);
    };

    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) {
        return await serveFile(candidate);
      }
      if (stat.isDirectory()) {
        const nestedIndex = path.join(candidate, 'index.html');
        if (existsSync(nestedIndex)) {
          return await serveFile(nestedIndex);
        }
      }
    } catch {
      // Fall through to SPA fallback if no file extension
    }

    if (ext) {
      return reply.code(404).send(notFoundBody);
    }

    const spaIndex = path.join(distDir, 'index.html');
    return await serveFile(spaIndex);
  });
}
