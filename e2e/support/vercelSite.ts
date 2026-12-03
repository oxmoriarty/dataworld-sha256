import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { headersFor, loadVercelConfig, rewriteFor } from '../../scripts/lib/vercel-config.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json',
};

export interface VercelSite {
  origin: string;
  close: () => Promise<void>;
}

/**
 * Serves a build directory the way `vercel.json` says Vercel will: existing files first, then the
 * rewrite to `index.html`, and the configured headers on every response, including the
 * Content-Security-Policy. It reads the real file, so the spec cannot drift from the config.
 * Plain HTTP on 127.0.0.1 (browsers treat it as a secure context).
 */
export async function startVercelSite(root: string): Promise<VercelSite> {
  const config = loadVercelConfig(path.resolve(import.meta.dirname, '../..'));
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    let file = path.join(root, pathname);
    let found = file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile();
    if (!found && rewriteFor(config, pathname) === '/index.html') {
      file = path.join(root, 'index.html');
      found = true;
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of headersFor(config, pathname)) headers[key] = value;
    if (!found) {
      res.writeHead(404, { ...headers, 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      ...headers,
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    });
    res.end(fs.readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
