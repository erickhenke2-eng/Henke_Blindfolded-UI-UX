import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { BlindfoldError } from '../types.js';
import {
  decodePngToRgba,
  resolveFlickVector,
  resolveViewportSpec,
  type BlindfoldDriver,
  type CapturedFrame,
  type ClickOptions,
  type DriverAttachOptions,
  type DriverLaunchOptions,
  type FlickDirection,
  type KeyModifier,
  type MouseButton,
  type ResolvedViewport,
  type ViewportSpec,
} from './DriverContract.js';
import { detectWindowsChromiumBrowser } from './windowsRuntime.js';

export const ALLOWED_CDP_METHODS = new Set<string>([
  'Page.captureScreenshot',
  'Page.navigate',
  'Page.getLayoutMetrics',
  'Input.dispatchMouseEvent',
  'Input.dispatchKeyEvent',
  'Emulation.setDeviceMetricsOverride',
]);

interface CdpJsonTarget {
  readonly id: string;
  readonly type: string;
  readonly webSocketDebuggerUrl?: string;
}

interface CdpResponseMessage {
  readonly id?: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code?: number; readonly message?: string };
}

interface PendingCdpCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface KeyDescriptor {
  readonly key: string;
  readonly code: string;
  readonly windowsVirtualKeyCode: number;
  readonly text?: string;
}

const CDP_KEY_MAP: Readonly<Record<string, KeyDescriptor>> = {
  enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  up: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  right: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  down: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  end: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
};

function resolveCdpKeyDescriptor(rawKey: string): KeyDescriptor {
  const lower = rawKey.trim().toLowerCase();
  const mapped = CDP_KEY_MAP[lower];
  if (mapped) {
    return mapped;
  }
  if (rawKey.length === 1) {
    const codePoint = rawKey.charCodeAt(0);
    const upper = rawKey.toUpperCase();
    const isAlpha = upper >= 'A' && upper <= 'Z';
    const isDigit = rawKey >= '0' && rawKey <= '9';
    return {
      key: rawKey,
      code: isAlpha ? `Key${upper}` : isDigit ? `Digit${rawKey}` : rawKey,
      windowsVirtualKeyCode: isAlpha ? upper.charCodeAt(0) : codePoint,
      text: rawKey,
    };
  }
  return {
    key: rawKey,
    code: rawKey,
    windowsVirtualKeyCode: 0,
  };
}

function modifierBitmask(modifiers: readonly KeyModifier[]): number {
  let mask = 0;
  for (const mod of modifiers) {
    if (mod === 'Alt') mask |= 1;
    else if (mod === 'Control') mask |= 2;
    else if (mod === 'Meta') mask |= 4;
    else if (mod === 'Shift') mask |= 8;
  }
  return mask;
}

export function buildWebView2LaunchEnv(
  port: number,
  baseEnv: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Invalid CDP debugging port: ${String(port)}`,
    );
  }

  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }

  const existingArgs = (out['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] ?? '')
    .split(/\s+/)
    .filter((token) => token.length > 0 && !token.startsWith('--remote-debugging-port='));

  existingArgs.push(`--remote-debugging-port=${port}`);
  out['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = existingArgs.join(' ');
  return out;
}

export async function allocateFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', (err) => reject(err));
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() =>
          reject(new BlindfoldError('ERR_DRIVER_ERROR', 'Failed to allocate free TCP port.')),
        );
        return;
      }
      const { port } = addr;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

function isChromiumStyleBinary(executablePath: string): boolean {
  const base = path.basename(executablePath).toLowerCase();
  return (
    base.includes('chrome') ||
    base.includes('msedge') ||
    base.includes('chromium') ||
    base.includes('electron') ||
    base.includes('headless_shell')
  );
}

async function pollCdpPageTargetWsUrl(
  baseHttpUrl: string,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const listUrl = `${baseHttpUrl.replace(/\/$/, '')}/json/list`;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(listUrl);
      if (res.ok) {
        const targets = (await res.json()) as CdpJsonTarget[];
        const pageTarget =
          targets.find((t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string') ??
          targets.find((t) => typeof t.webSocketDebuggerUrl === 'string');
        if (pageTarget?.webSocketDebuggerUrl) {
          return pageTarget.webSocketDebuggerUrl;
        }
      }
    } catch {
      // CDP endpoint not up yet; retry until deadline.
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  throw new BlindfoldError(
    'ERR_DRIVER_ERROR',
    `Timed out waiting for CDP page target at ${listUrl}`,
  );
}

export class WebView2CdpDriver implements BlindfoldDriver {
  public readonly kind = 'webview2-cdp' as const;

  private ws: WebSocket | null = null;
  private childProcess: ChildProcess | null = null;
  private tempUserDataDir: string | null = null;
  private nextMessageId = 1;
  private readonly pending = new Map<number, PendingCdpCall>();
  private viewport: ResolvedViewport = resolveViewportSpec('desktop1080p');

  private requireWs(): WebSocket {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'WebView2CdpDriver is not connected to a CDP target.',
      );
    }
    return this.ws;
  }

  public async sendCdpCommand<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15000,
  ): Promise<T> {
    if (!ALLOWED_CDP_METHODS.has(method)) {
      throw new BlindfoldError(
        'ERR_CDP_FORBIDDEN_DOMAIN',
        `CDP method "${method}" is forbidden by blindfold allowlist.`,
        { method },
      );
    }

    const ws = this.requireWs();
    const id = this.nextMessageId++;
    const payload = JSON.stringify({ id, method, params });

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new BlindfoldError(
            'ERR_DRIVER_ERROR',
            `CDP command "${method}" timed out after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (result) => resolve(result as T),
        reject,
        timer,
      });

      ws.send(payload, (err) => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            this.pending.delete(id);
            clearTimeout(entry.timer);
            reject(
              new BlindfoldError(
                'ERR_DRIVER_ERROR',
                `CDP send failed for "${method}": ${err.message}`,
              ),
            );
          }
        }
      });
    });
  }

  private async connectWebSocket(wsUrl: string, timeoutMs = 15000): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.terminate();
        reject(
          new BlindfoldError(
            'ERR_DRIVER_ERROR',
            `CDP WebSocket connection timed out: ${wsUrl}`,
          ),
        );
      }, timeoutMs);

      ws.once('open', () => {
        clearTimeout(timer);
        this.ws = ws;
        ws.on('message', (data: WebSocket.RawData) => {
          this.handleWsMessage(data.toString());
        });
        ws.on('close', () => {
          this.rejectAllPending('CDP WebSocket closed');
          this.ws = null;
        });
        resolve();
      });

      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(
          new BlindfoldError(
            'ERR_DRIVER_ERROR',
            `CDP WebSocket error: ${err.message}`,
          ),
        );
      });
    });
  }

  private handleWsMessage(raw: string): void {
    let parsed: CdpResponseMessage;
    try {
      parsed = JSON.parse(raw) as CdpResponseMessage;
    } catch {
      return;
    }
    if (typeof parsed.id !== 'number') {
      return;
    }
    const entry = this.pending.get(parsed.id);
    if (!entry) {
      return;
    }
    this.pending.delete(parsed.id);
    clearTimeout(entry.timer);

    if (parsed.error) {
      entry.reject(
        new BlindfoldError(
          'ERR_DRIVER_ERROR',
          `CDP error (${String(parsed.error.code ?? 'unknown')}): ${parsed.error.message ?? 'unknown error'}`,
        ),
      );
      return;
    }
    entry.resolve(parsed.result ?? {});
  }

  private rejectAllPending(reason: string): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new BlindfoldError('ERR_DRIVER_ERROR', reason));
      this.pending.delete(id);
    }
  }

  public async launch(options: DriverLaunchOptions): Promise<void> {
    await this.close();

    this.viewport = resolveViewportSpec(options.viewport ?? 'desktop1080p');
    const port = await allocateFreePort();
    const mergedBaseEnv: Record<string, string | undefined> = {
      ...process.env,
      ...options.env,
    };
    const launchEnv = buildWebView2LaunchEnv(port, mergedBaseEnv);

    let executablePath = options.executablePath;
    if (!executablePath) {
      const detected = detectWindowsChromiumBrowser(undefined, options.channel);
      executablePath = detected.executablePath;
    }
    if (!executablePath) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'WebView2CdpDriver.launch requires executablePath or an installed Chromium/Chrome/Edge browser.',
      );
    }

    const args = [...(options.args ?? [])];
    if (isChromiumStyleBinary(executablePath)) {
      if (!args.some((a) => a.startsWith('--remote-debugging-port='))) {
        args.push(`--remote-debugging-port=${port}`);
      }
      if (options.headless !== false && !args.some((a) => a.startsWith('--headless'))) {
        args.push('--headless=new');
      }
      if (!args.some((a) => a.startsWith('--user-data-dir='))) {
        const tmpDir = path.join(
          os.tmpdir(),
          `henke-cdp-${process.pid}-${crypto.randomUUID()}`,
        );
        fs.mkdirSync(tmpDir, { recursive: true });
        this.tempUserDataDir = tmpDir;
        args.push(`--user-data-dir=${tmpDir}`);
      }
      if (!args.includes('--no-first-run')) {
        args.push('--no-first-run');
      }
      if (!args.includes('--no-default-browser-check')) {
        args.push('--no-default-browser-check');
      }
      if (options.url && !args.includes(options.url)) {
        args.push(options.url);
      }
    }

    const child = spawn(executablePath, args, {
      cwd: options.cwd,
      env: launchEnv,
      stdio: 'ignore',
      windowsHide: true,
    });
    this.childProcess = child;

    const timeoutMs = options.startupTimeoutMs ?? 15000;
    const wsUrl = await pollCdpPageTargetWsUrl(`http://127.0.0.1:${port}`, timeoutMs);
    await this.connectWebSocket(wsUrl, timeoutMs);

    await this.resizeViewport(this.viewport);
    if (options.url && !isChromiumStyleBinary(executablePath)) {
      await this.sendCdpCommand('Page.navigate', { url: options.url }, timeoutMs);
    }
    await this.sendCdpCommand('Page.getLayoutMetrics', {});
  }

  public async attach(options: DriverAttachOptions): Promise<void> {
    await this.close();

    this.viewport = resolveViewportSpec(options.viewport ?? 'desktop1080p');
    const timeoutMs = options.timeoutMs ?? 15000;
    const rawTarget =
      options.cdpUrl ??
      (options.cdpPort !== undefined
        ? `http://127.0.0.1:${options.cdpPort}`
        : undefined);

    if (!rawTarget) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'WebView2CdpDriver.attach requires cdpPort or cdpUrl.',
      );
    }

    const wsUrl = rawTarget.startsWith('ws://') || rawTarget.startsWith('wss://')
      ? rawTarget
      : await pollCdpPageTargetWsUrl(rawTarget, timeoutMs);

    await this.connectWebSocket(wsUrl, timeoutMs);
    if (options.url) {
      await this.sendCdpCommand('Page.navigate', { url: options.url }, timeoutMs);
    }
    await this.resizeViewport(this.viewport);
  }

  public async captureRgbaFrame(): Promise<CapturedFrame> {
    const scaleClip = this.viewport.scaleFactor !== 1 ? 1 / this.viewport.scaleFactor : 1;
    const result = await this.sendCdpCommand<{ data?: string }>(
      'Page.captureScreenshot',
      {
        format: 'png',
        fromSurface: true,
        clip: {
          x: 0,
          y: 0,
          width: this.viewport.width,
          height: this.viewport.height,
          scale: scaleClip,
        },
      },
    );

    if (typeof result.data !== 'string' || result.data.length === 0) {
      throw new BlindfoldError(
        'ERR_INVALID_IMAGE',
        'Page.captureScreenshot returned empty image payload.',
      );
    }

    const pngBuffer = Buffer.from(result.data, 'base64');
    return decodePngToRgba(pngBuffer, {
      scaleFactor: this.viewport.scaleFactor,
      dpiScalePercent: this.viewport.dpiScalePercent,
    });
  }

  public async dispatchClick(
    x: number,
    y: number,
    opts: ClickOptions = {},
  ): Promise<void> {
    const button: MouseButton = opts.button ?? 'left';
    const clickCount = opts.clickCount ?? 1;
    const delayMs = opts.delayMs ?? 15;

    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
    });

    for (let i = 1; i <= clickCount; i++) {
      await this.sendCdpCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button,
        clickCount: i,
      });
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      await this.sendCdpCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button,
        clickCount: i,
      });
    }
  }

  public async dispatchDoubleClick(x: number, y: number): Promise<void> {
    await this.dispatchClick(x, y, { button: 'left', clickCount: 2, delayMs: 12 });
  }

  public async dispatchRightClick(
    x: number,
    y: number,
    delayMs = 15,
  ): Promise<void> {
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      buttons: 0,
    });
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'right',
      buttons: 2,
      clickCount: 1,
    });
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'right',
      buttons: 0,
      clickCount: 1,
    });
  }

  public async dispatchFlickRight(
    x: number,
    y: number,
    direction: FlickDirection,
    distancePx = 24,
    durationMs = 120,
  ): Promise<void> {
    const { dx, dy, clampedDurationMs } = resolveFlickVector(
      direction,
      distancePx,
      durationMs,
    );
    const steps = 4;
    const stepDelayMs = Math.max(4, Math.floor(clampedDurationMs / steps));
    const tx = x + dx;
    const ty = y + dy;

    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      buttons: 0,
    });
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'right',
      buttons: 2,
      clickCount: 1,
    });
    try {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        await this.sendCdpCommand('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: x + dx * t,
          y: y + dy * t,
          button: 'right',
          buttons: 2,
        });
        if (i < steps) {
          await new Promise((r) => setTimeout(r, stepDelayMs));
        }
      }
    } finally {
      await this.sendCdpCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: tx,
        y: ty,
        button: 'right',
        buttons: 0,
        clickCount: 1,
      });
    }
  }

  public async dispatchHoldAb(
    x: number,
    y: number,
    durationMs = 250,
  ): Promise<CapturedFrame> {
    const holdMs = Math.max(10, Math.round(durationMs));
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      buttons: 0,
    });
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    try {
      await new Promise((r) => setTimeout(r, holdMs));
      return await this.captureRgbaFrame();
    } finally {
      await this.sendCdpCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
    }
  }

  public async dispatchDrag(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    steps = 10,
  ): Promise<void> {
    const totalSteps = Math.max(2, steps);
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: fromX,
      y: fromY,
      button: 'none',
    });
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: fromX,
      y: fromY,
      button: 'left',
      clickCount: 1,
    });

    for (let i = 1; i <= totalSteps; i++) {
      const t = i / totalSteps;
      const cx = fromX + (toX - fromX) * t;
      const cy = fromY + (toY - fromY) * t;
      await this.sendCdpCommand('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: cx,
        y: cy,
        button: 'left',
      });
    }

    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: toX,
      y: toY,
      button: 'left',
      clickCount: 1,
    });
  }

  public async dispatchType(text: string): Promise<void> {
    for (const ch of text) {
      if (ch === '\n' || ch === '\r') {
        await this.dispatchKey('Enter');
        continue;
      }
      await this.sendCdpCommand('Input.dispatchKeyEvent', {
        type: 'keyDown',
        text: ch,
        unmodifiedText: ch,
        key: ch,
      });
      await this.sendCdpCommand('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: ch,
      });
    }
  }

  public async dispatchKey(
    key: string,
    modifiers: readonly KeyModifier[] = [],
  ): Promise<void> {
    const desc = resolveCdpKeyDescriptor(key);
    const modMask = modifierBitmask(modifiers);
    await this.sendCdpCommand('Input.dispatchKeyEvent', {
      type: desc.text ? 'keyDown' : 'rawKeyDown',
      key: desc.key,
      code: desc.code,
      windowsVirtualKeyCode: desc.windowsVirtualKeyCode,
      modifiers: modMask,
      ...(desc.text && modifiers.length === 0
        ? { text: desc.text, unmodifiedText: desc.text }
        : {}),
    });
    await this.sendCdpCommand('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: desc.key,
      code: desc.code,
      windowsVirtualKeyCode: desc.windowsVirtualKeyCode,
      modifiers: modMask,
    });
  }

  public async dispatchScroll(
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): Promise<void> {
    await this.sendCdpCommand('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX,
      deltaY,
    });
  }

  public async resizeViewport(spec: ViewportSpec): Promise<ResolvedViewport> {
    const next = resolveViewportSpec(spec);
    await this.sendCdpCommand('Emulation.setDeviceMetricsOverride', {
      width: next.width,
      height: next.height,
      deviceScaleFactor: next.scaleFactor,
      mobile: false,
    });
    this.viewport = next;
    return { ...this.viewport };
  }

  public async getViewport(): Promise<ResolvedViewport> {
    return { ...this.viewport };
  }

  public async close(): Promise<void> {
    this.rejectAllPending('WebView2CdpDriver closed');
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors during teardown.
      }
      this.ws = null;
    }
    if (this.childProcess) {
      if (!this.childProcess.killed) {
        this.childProcess.kill();
      }
      this.childProcess = null;
    }
    if (this.tempUserDataDir) {
      try {
        fs.rmSync(this.tempUserDataDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of temp user-data-dir.
      }
      this.tempUserDataDir = null;
    }
  }
}
