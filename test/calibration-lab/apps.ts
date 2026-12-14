import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CalibrationLabServer {
  readonly baseUrl: string;
  readonly flawedUrl: string;
  readonly goldenUrl: string;
  close(): Promise<void>;
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));

export async function startCalibrationLabServer(): Promise<CalibrationLabServer> {
  const flawedHtml = fs.readFileSync(path.join(THIS_DIR, 'flawed-app.html'), 'utf8');
  const goldenHtml = fs.readFileSync(path.join(THIS_DIR, 'golden-app.html'), 'utf8');

  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    if (pathname === '/flawed' || pathname === '/flawed-app.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(flawedHtml);
      return;
    }
    if (pathname === '/golden' || pathname === '/golden-app.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(goldenHtml);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html><body><a href="/flawed">flawed</a> | <a href="/golden">golden</a></body></html>',
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    flawedUrl: `${baseUrl}/flawed`,
    goldenUrl: `${baseUrl}/golden`,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
