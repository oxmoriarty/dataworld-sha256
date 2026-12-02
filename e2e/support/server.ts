import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const DIST = path.resolve(import.meta.dirname, '../../dist');
/** Build variant with the auth double and the session hook. Used by the route guard specs only. */
export const E2E_DIST = path.resolve(import.meta.dirname, '../../dist-e2e');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json',
};

/** API style paths the fake backend answers. Their responses are deliberately cacheable. */
const API_PREFIXES = ['/auth/', '/rest/', '/rpc/', '/storage/'];

export interface ServedRequest {
  path: string;
  /**
   * True when the browser fetched the worker script itself (register or update check), which it
   * marks with the `Service-Worker: script` header. Chromium runs these checks from the browser
   * process, so `context.setOffline()` does not block them.
   */
  workerScriptCheck: boolean;
}

export interface TestSite {
  /** Directory holding the served files. Tests may edit it to simulate a new deployment. */
  root: string;
  origin: string;
  /** Every request the server received, in order. */
  requests: ServedRequest[];
  close: () => Promise<void>;
}

/** Copies a build (production by default) to a temp directory and adds one synthetic sample CSV. */
export function copyBuild(from: string = DIST): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-e2e-'));
  fs.cpSync(from, root, { recursive: true });
  fs.mkdirSync(path.join(root, 'samples'));
  fs.writeFileSync(path.join(root, 'samples', 'world-entities.csv'), 'id,name\n1,Synthetic\n');
  fs.writeFileSync(path.join(root, 'samples', 'world-other.csv'), 'id,name\n2,Synthetic\n');
  return root;
}

/**
 * Static server with the single-page-app fallback hosts usually provide: a path without a file
 * extension answers with `index.html`. Missing files with an extension answer 404.
 */
export async function startSite(root = copyBuild()): Promise<TestSite> {
  const requests: ServedRequest[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    requests.push({
      path: url.pathname + url.search,
      workerScriptCheck: req.headers['service-worker'] === 'script',
    });
    const send = (status: number, body: string | Buffer, headers: Record<string, string>) => {
      res.writeHead(status, { 'access-control-allow-origin': '*', ...headers });
      res.end(body);
    };

    if (API_PREFIXES.some((p) => url.pathname.startsWith(p))) {
      send(200, JSON.stringify({ private: 'user-data' }), {
        'content-type': 'application/json',
        'cache-control': 'public, max-age=3600',
      });
      return;
    }

    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) {
      send(403, 'forbidden', { 'content-type': 'text/plain' });
      return;
    }
    const ext = path.extname(file);
    if (ext === '') file = path.join(root, 'index.html');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      send(404, 'not found', { 'content-type': 'text/plain' });
      return;
    }
    send(200, fs.readFileSync(file), {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      // no-cache keeps the browser HTTP cache from answering offline, so every offline result
      // below comes from the service worker or from the network failing.
      'cache-control': 'no-cache',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    root,
    origin: `http://127.0.0.1:${String(port)}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          fs.rmSync(root, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

/** Simulates deploying a new version: a renamed stylesheet changes the precache list. */
export function deployNewVersion(root: string): void {
  const assets = path.join(root, 'assets');
  const css = fs.readdirSync(assets).find((f) => f.startsWith('index-') && f.endsWith('.css'));
  if (!css) throw new Error('entry stylesheet not found');
  const renamed = css.replace('.css', '-v2.css');
  fs.copyFileSync(path.join(assets, css), path.join(assets, renamed));
  fs.appendFileSync(path.join(assets, renamed), '\n/* v2 */\n');
  for (const name of ['index.html', 'sw.js']) {
    const file = path.join(root, name);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(css, renamed));
  }
}

/** Names of files that belong to protected views, from the source tree. */
export function protectedChunkPrefixes(): string[] {
  const dir = path.resolve(import.meta.dirname, '../../src/app/protected');
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
    .map((f) => f.replace('.tsx', ''));
}

export function readPrecacheManifest(root: string): { url: string; revision: string | null }[] {
  const source = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const match = /\[\{"revision":.*?\}\]/s.exec(source);
  if (!match) throw new Error('precache manifest not found in sw.js');
  return JSON.parse(match[0]) as { url: string; revision: string | null }[];
}
