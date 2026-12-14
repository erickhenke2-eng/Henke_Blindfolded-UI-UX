import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZeroRepoJail } from '../jail/index.js';
import { BlindfoldError, type BlindfoldErrorCode } from '../types.js';
import type { ScreenQuadrant } from '../vision/index.js';
import {
  BlindfoldSessionController,
  type SessionActInput,
  type SessionFinishOptions,
  type SessionStartOptions,
} from './BlindfoldSessionController.js';

export interface DaemonConnectionInfo {
  readonly pid: number;
  readonly port: number;
  readonly secret: string;
  readonly sessionId: string;
  readonly sessionDir: string;
  readonly startedAtIso: string;
  readonly status: 'active' | 'closed';
}

interface DaemonErrorPayload {
  readonly ok: false;
  readonly errorCode: BlindfoldErrorCode;
  readonly message: string;
}

const DAEMON_FILE_NAME = 'daemon.json';
const DAEMON_ERR_FILE_NAME = 'daemon-error.json';

function atomicWriteJson(filePath: string, data: unknown): void {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${path.basename(resolved)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmp, resolved);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          reject(new BlindfoldError('ERR_DRIVER_ERROR', 'Request body must be a JSON object.'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch (err) {
        reject(
          new BlindfoldError(
            'ERR_DRIVER_ERROR',
            `Invalid JSON request body: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function verifySecret(provided: string | undefined, expected: string): boolean {
  if (!provided || provided.length === 0) {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function resolveDaemonEntryScript(): string {
  const thisFile = fileURLToPath(import.meta.url);
  let cur = path.dirname(thisFile);
  for (let i = 0; i < 5; i++) {
    const pkg = path.join(cur, 'package.json');
    const candidate = path.join(cur, 'dist', 'session', 'daemonEntry.js');
    if (fs.existsSync(pkg) && fs.existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  throw new BlindfoldError(
    'ERR_DRIVER_ERROR',
    'Compiled daemon entry dist/session/daemonEntry.js not found. Run `npm run build` first.',
  );
}

export async function runSessionDaemonServer(
  options: SessionStartOptions,
): Promise<void> {
  const sessionDir = path.resolve(
    options.sessionDir ??
      path.join(
        os.tmpdir(),
        'henke-blindfold',
        `session-${crypto.randomBytes(5).toString('hex')}`,
      ),
  );
  const resolvedOpts: SessionStartOptions = {
    ...options,
    sessionDir,
  };

  let controller: BlindfoldSessionController;
  try {
    controller = await BlindfoldSessionController.start(resolvedOpts);
  } catch (err) {
    const code: BlindfoldErrorCode =
      err instanceof BlindfoldError ? err.code : 'ERR_DRIVER_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    // Only write daemon-error if path is safe (not a jail violation)
    if (code !== 'ERR_REPO_JAIL_VIOLATION') {
      atomicWriteJson(path.join(sessionDir, DAEMON_ERR_FILE_NAME), {
        ok: false,
        errorCode: code,
        message,
      } satisfies DaemonErrorPayload);
    }
    throw err;
  }

  const secret = crypto.randomBytes(32).toString('hex');
  const daemonJsonPath = path.join(controller.getSessionDir(), DAEMON_FILE_NAME);

  const server = http.createServer(async (req, res) => {
    const sendJson = (statusCode: number, payload: unknown): void => {
      const body = JSON.stringify(payload);
      res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body, 'utf8'),
      });
      res.end(body);
    };

    const headerSecret = req.headers['x-blindfold-secret'];
    const providedSecret = Array.isArray(headerSecret) ? headerSecret[0] : headerSecret;
    if (!verifySecret(providedSecret, secret)) {
      sendJson(401, {
        ok: false,
        errorCode: 'ERR_SESSION_INVALID',
        message: 'Unauthorized session daemon request.',
      });
      return;
    }

    try {
      const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
      if (req.method === 'GET' && urlPath === '/health') {
        sendJson(200, {
          ok: true,
          sessionId: controller.getSessionId(),
          sessionDir: controller.getSessionDir(),
        });
        return;
      }

      if (req.method !== 'POST') {
        sendJson(405, {
          ok: false,
          errorCode: 'ERR_DRIVER_ERROR',
          message: `Unsupported method ${req.method}`,
        });
        return;
      }

      const body = await readJsonBody(req);

      if (urlPath === '/squint') {
        const result = await controller.squint();
        sendJson(200, result);
        return;
      }

      if (urlPath === '/look') {
        const result = await controller.look();
        sendJson(200, result);
        return;
      }

      if (urlPath === '/focus') {
        const quadrant = body.quadrant as ScreenQuadrant | undefined;
        if (!quadrant) {
          throw new BlindfoldError('ERR_DRIVER_ERROR', 'Missing required field "quadrant".');
        }
        const targetLabel =
          typeof body.targetLabel === 'string' ? body.targetLabel : undefined;
        const result = await controller.focus(quadrant, targetLabel);
        sendJson(200, result);
        return;
      }

      if (urlPath === '/act') {
        const result = await controller.act(body as unknown as SessionActInput);
        sendJson(200, result);
        return;
      }

      if (urlPath === '/finish') {
        const result = await controller.finish(body as unknown as SessionFinishOptions);
        const closedInfo: DaemonConnectionInfo = {
          pid: process.pid,
          port: (server.address() as AddressInfo).port,
          secret,
          sessionId: controller.getSessionId(),
          sessionDir: controller.getSessionDir(),
          startedAtIso: new Date().toISOString(),
          status: 'closed',
        };
        atomicWriteJson(daemonJsonPath, closedInfo);
        sendJson(200, result);
        setImmediate(() => {
          server.close(() => {
            process.exit(0);
          });
        });
        return;
      }

      sendJson(404, {
        ok: false,
        errorCode: 'ERR_DRIVER_ERROR',
        message: `Unknown daemon route: ${urlPath}`,
      });
    } catch (err) {
      if (err instanceof BlindfoldError) {
        sendJson(400, {
          ok: false,
          errorCode: err.code,
          message: err.message,
        });
        return;
      }
      sendJson(500, {
        ok: false,
        errorCode: 'ERR_DRIVER_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const info: DaemonConnectionInfo = {
    pid: process.pid,
    port: addr.port,
    secret,
    sessionId: controller.getSessionId(),
    sessionDir: controller.getSessionDir(),
    startedAtIso: new Date().toISOString(),
    status: 'active',
  };
  atomicWriteJson(daemonJsonPath, info);

  const shutdownHandler = (): void => {
    controller
      .finish({ skipPostAudit: true })
      .catch(() => {})
      .finally(() => {
        server.close(() => process.exit(0));
      });
  };
  process.once('SIGTERM', shutdownHandler);
  process.once('SIGINT', shutdownHandler);
}

export async function startSessionDaemon(
  options: SessionStartOptions,
): Promise<DaemonConnectionInfo> {
  const resolvedDir = path.resolve(
    options.sessionDir ??
      path.join(
        os.tmpdir(),
        'henke-blindfold',
        `session-${crypto.randomBytes(5).toString('hex')}`,
      ),
  );
  // Enforce ZeroRepoJail synchronously before spawning child
  ZeroRepoJail.assertCleanRoomPath(resolvedDir, options.forbiddenRoots ?? []);

  const daemonFile = path.join(resolvedDir, DAEMON_FILE_NAME);
  const errorFile = path.join(resolvedDir, DAEMON_ERR_FILE_NAME);
  if (fs.existsSync(errorFile)) {
    fs.unlinkSync(errorFile);
  }
  if (fs.existsSync(daemonFile)) {
    const prev = JSON.parse(fs.readFileSync(daemonFile, 'utf8')) as DaemonConnectionInfo;
    if (prev.status === 'active') {
      throw new BlindfoldError(
        'ERR_SESSION_INVALID',
        `Session directory already has an active daemon (pid=${prev.pid}, port=${prev.port}): ${resolvedDir}`,
      );
    }
    fs.unlinkSync(daemonFile);
  }

  const entryScript = resolveDaemonEntryScript();
  const payloadB64 = Buffer.from(
    JSON.stringify({ ...options, sessionDir: resolvedDir }),
    'utf8',
  ).toString('base64');

  const child = spawn(process.execPath, [entryScript], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      BLINDFOLD_DAEMON_OPTS_B64: payloadB64,
    },
  });
  child.unref();

  let exitCode: number | null = null;
  child.once('exit', (code) => {
    exitCode = code ?? 1;
  });

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (fs.existsSync(errorFile)) {
      const errInfo = JSON.parse(fs.readFileSync(errorFile, 'utf8')) as DaemonErrorPayload;
      throw new BlindfoldError(errInfo.errorCode, errInfo.message);
    }
    if (fs.existsSync(daemonFile)) {
      const info = JSON.parse(fs.readFileSync(daemonFile, 'utf8')) as DaemonConnectionInfo;
      if (info.status === 'active' && info.port > 0) {
        return info;
      }
    }
    if (exitCode !== null && !fs.existsSync(daemonFile)) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Session daemon exited during startup (code=${exitCode}).`,
      );
    }
    await new Promise((r) => setTimeout(r, 60));
  }

  throw new BlindfoldError(
    'ERR_DRIVER_ERROR',
    `Timed out waiting for session daemon startup in ${resolvedDir}.`,
  );
}

export function readDaemonConnection(sessionDir: string): DaemonConnectionInfo {
  const resolvedDir = path.resolve(sessionDir);
  const daemonFile = path.join(resolvedDir, DAEMON_FILE_NAME);
  if (!fs.existsSync(daemonFile)) {
    throw new BlindfoldError(
      'ERR_SESSION_INVALID',
      `No active session daemon found in ${resolvedDir}. Run \`blindfold session start\` first.`,
    );
  }
  const info = JSON.parse(fs.readFileSync(daemonFile, 'utf8')) as DaemonConnectionInfo;
  if (info.status !== 'active') {
    throw new BlindfoldError(
      'ERR_SESSION_INVALID',
      `Session "${info.sessionId}" in ${resolvedDir} is closed.`,
    );
  }
  return info;
}

export async function callSessionDaemon<T = Record<string, unknown>>(
  sessionDir: string,
  route: '/squint' | '/look' | '/focus' | '/act' | '/finish',
  payload: Record<string, unknown> = {},
): Promise<T> {
  const info = readDaemonConnection(sessionDir);
  const bodyStr = JSON.stringify(payload);

  const response = await new Promise<{ statusCode: number; text: string }>((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: info.port,
        path: route,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(bodyStr, 'utf8'),
          'x-blindfold-secret': info.secret,
        },
        timeout: 90000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 500,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Daemon request ${route} timed out`));
    });
    req.on('error', (err) => reject(err));
    req.write(bodyStr);
    req.end();
  });

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(response.text) as Record<string, unknown>;
  } catch {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Invalid response from session daemon (HTTP ${response.statusCode}): ${response.text}`,
    );
  }

  if (response.statusCode >= 400 || parsed.ok === false) {
    const code =
      typeof parsed.errorCode === 'string'
        ? (parsed.errorCode as BlindfoldErrorCode)
        : 'ERR_DRIVER_ERROR';
    const msg =
      typeof parsed.message === 'string'
        ? parsed.message
        : `Session daemon returned HTTP ${response.statusCode}`;
    throw new BlindfoldError(code, msg);
  }

  return parsed as T;
}
