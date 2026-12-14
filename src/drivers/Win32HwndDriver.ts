import { spawn, type ChildProcess } from 'node:child_process';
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
  type ResolvedViewport,
  type ViewportSpec,
} from './DriverContract.js';
import {
  Win32BridgeClient,
  type Win32CaptureResult,
  type Win32FindWindowQuery,
  type Win32FindWindowResult,
  type Win32WindowInfo,
} from './WindowsCursorGuard.js';

export class Win32HwndDriver implements BlindfoldDriver {
  public readonly kind = 'win32-hwnd' as const;

  private readonly bridge: Win32BridgeClient;
  private hwnd: number | null = null;
  private lastTargetChildHwnd: number | null = null;
  private childProcess: ChildProcess | null = null;
  private ownsProcess = false;
  private viewport: ResolvedViewport = resolveViewportSpec('win150');

  constructor(pythonPath?: string) {
    this.bridge = new Win32BridgeClient(pythonPath);
  }

  private requireHwnd(): number {
    if (this.hwnd === null || this.hwnd <= 0) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'Win32HwndDriver is not attached to any HWND.',
      );
    }
    return this.hwnd;
  }

  private async waitForWindow(
    query: Win32FindWindowQuery,
    timeoutMs: number,
  ): Promise<Win32FindWindowResult> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = await this.bridge.call<Win32FindWindowResult>(
        'find_window',
        { ...query },
        5000,
      );
      if (res.found && res.hwnd !== null) {
        return res;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Timed out waiting for Win32 window matching query (${JSON.stringify(query)})`,
    );
  }

  public async launch(options: DriverLaunchOptions): Promise<void> {
    await this.close();

    if (!options.executablePath || options.executablePath.trim().length === 0) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'Win32HwndDriver.launch requires executablePath.',
      );
    }

    await this.bridge.start();

    const mergedEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...process.env, ...options.env })) {
      if (typeof v === 'string') {
        mergedEnv[k] = v;
      }
    }

    const child = spawn(options.executablePath, [...(options.args ?? [])], {
      cwd: options.cwd,
      env: mergedEnv,
      stdio: 'ignore',
      windowsHide: false,
    });

    if (typeof child.pid !== 'number') {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Failed to spawn Win32 process: ${options.executablePath}`,
      );
    }

    this.childProcess = child;
    this.ownsProcess = true;

    const timeoutMs = options.startupTimeoutMs ?? 15000;
    const found = await this.waitForWindow(
      {
        pid: child.pid,
        ...(options.titleContains ? { titleContains: options.titleContains } : {}),
        ...(options.processName ? { processName: options.processName } : {}),
      },
      timeoutMs,
    );

    this.hwnd = found.hwnd;
    this.lastTargetChildHwnd = found.hwnd;

    if (options.viewport) {
      await this.resizeViewport(options.viewport);
    } else {
      await this.getViewport();
    }
  }

  public async attach(options: DriverAttachOptions): Promise<void> {
    await this.close();

    if (
      options.hwnd === undefined &&
      options.pid === undefined &&
      !options.processName &&
      !options.titleContains
    ) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'Win32HwndDriver.attach requires at least one of hwnd, pid, processName, or titleContains.',
      );
    }

    await this.bridge.start();

    const found = await this.waitForWindow(
      {
        ...(options.hwnd !== undefined ? { hwnd: options.hwnd } : {}),
        ...(options.pid !== undefined ? { pid: options.pid } : {}),
        ...(options.processName ? { processName: options.processName } : {}),
        ...(options.titleContains ? { titleContains: options.titleContains } : {}),
      },
      options.timeoutMs ?? 10000,
    );

    this.hwnd = found.hwnd;
    this.lastTargetChildHwnd = found.hwnd;
    this.ownsProcess = false;

    if (options.viewport) {
      await this.resizeViewport(options.viewport);
    } else {
      await this.getViewport();
    }
  }

  public async getWindowInfo(): Promise<Win32WindowInfo> {
    const hwnd = this.requireHwnd();
    return await this.bridge.call<Win32WindowInfo>('get_window_info', { hwnd });
  }

  public async captureRgbaFrame(): Promise<CapturedFrame> {
    const hwnd = this.requireHwnd();
    const res = await this.bridge.call<Win32CaptureResult>('capture_window', {
      hwnd,
      clientOnly: true,
    });
    const pngBuffer = Buffer.from(res.pngBase64, 'base64');
    return decodePngToRgba(pngBuffer, {
      scaleFactor: res.scaleFactor,
      dpiScalePercent: res.dpiScalePercent,
    });
  }

  public async dispatchClick(
    x: number,
    y: number,
    opts: ClickOptions = {},
  ): Promise<void> {
    const hwnd = this.requireHwnd();
    const res = await this.bridge.call<{ ok: boolean; targetHwnd: number }>(
      'post_click',
      {
        hwnd,
        x,
        y,
        button: opts.button ?? 'left',
        clickCount: opts.clickCount ?? 1,
        delayMs: opts.delayMs ?? 15,
      },
    );
    this.lastTargetChildHwnd = res.targetHwnd;
  }

  public async dispatchDoubleClick(x: number, y: number): Promise<void> {
    const hwnd = this.requireHwnd();
    const res = await this.bridge.call<{ ok: boolean; targetHwnd: number }>(
      'post_double_click',
      { hwnd, x, y },
    );
    this.lastTargetChildHwnd = res.targetHwnd;
  }

  public async dispatchRightClick(
    x: number,
    y: number,
    delayMs = 15,
  ): Promise<void> {
    const hwnd = this.requireHwnd();
    const res = await this.bridge.call<{ ok: boolean; targetHwnd: number }>(
      'post_right_click',
      { hwnd, x, y, delayMs },
    );
    this.lastTargetChildHwnd = res.targetHwnd;
  }

  public async dispatchFlickRight(
    x: number,
    y: number,
    direction: FlickDirection,
    distancePx = 24,
    durationMs = 120,
  ): Promise<void> {
    const hwnd = this.requireHwnd();
    const { clampedDurationMs } = resolveFlickVector(
      direction,
      distancePx,
      durationMs,
    );
    const res = await this.bridge.call<{ ok: boolean; targetHwnd: number }>(
      'post_flick_right',
      {
        hwnd,
        x,
        y,
        direction,
        distancePx,
        durationMs: clampedDurationMs,
      },
    );
    this.lastTargetChildHwnd = res.targetHwnd;
  }

  public async dispatchHoldAb(
    x: number,
    y: number,
    durationMs = 250,
  ): Promise<CapturedFrame> {
    const hwnd = this.requireHwnd();
    const holdMs = Math.max(10, Math.round(durationMs));
    const res = await this.bridge.call<{
      ok: boolean;
      targetHwnd: number;
      capture: Win32CaptureResult;
    }>(
      'post_hold_ab',
      { hwnd, x, y, durationMs: holdMs },
      Math.max(15000, holdMs + 10000),
    );
    this.lastTargetChildHwnd = res.targetHwnd;
    const pngBuffer = Buffer.from(res.capture.pngBase64, 'base64');
    return decodePngToRgba(pngBuffer, {
      scaleFactor: res.capture.scaleFactor,
      dpiScalePercent: res.capture.dpiScalePercent,
    });
  }

  public async dispatchDrag(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    steps = 10,
  ): Promise<void> {
    const hwnd = this.requireHwnd();
    const res = await this.bridge.call<{ ok: boolean; targetHwnd: number }>(
      'post_drag',
      { hwnd, fromX, fromY, toX, toY, steps },
    );
    this.lastTargetChildHwnd = res.targetHwnd;
  }

  public async dispatchType(text: string): Promise<void> {
    const hwnd = this.requireHwnd();
    await this.bridge.call('post_type', {
      hwnd,
      targetHwnd: this.lastTargetChildHwnd ?? hwnd,
      text,
    });
  }

  public async dispatchKey(
    key: string,
    modifiers: readonly KeyModifier[] = [],
  ): Promise<void> {
    const hwnd = this.requireHwnd();
    await this.bridge.call('post_key', {
      hwnd,
      targetHwnd: this.lastTargetChildHwnd ?? hwnd,
      key,
      modifiers,
    });
  }

  public async dispatchScroll(
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): Promise<void> {
    const hwnd = this.requireHwnd();
    await this.bridge.call('post_scroll', {
      hwnd,
      x,
      y,
      deltaX,
      deltaY,
    });
  }

  public async resizeViewport(spec: ViewportSpec): Promise<ResolvedViewport> {
    const hwnd = this.requireHwnd();
    const requested = resolveViewportSpec(spec);
    const info = await this.bridge.call<Win32WindowInfo>('resize_window', {
      hwnd,
      width: requested.width,
      height: requested.height,
    });
    this.viewport = resolveViewportSpec({
      width: info.clientRect.width,
      height: info.clientRect.height,
      scaleFactor: info.scaleFactor,
      dpiScalePercent: info.dpiScalePercent,
    });
    return { ...this.viewport };
  }

  public async getViewport(): Promise<ResolvedViewport> {
    const info = await this.getWindowInfo();
    this.viewport = resolveViewportSpec({
      width: info.clientRect.width,
      height: info.clientRect.height,
      scaleFactor: info.scaleFactor,
      dpiScalePercent: info.dpiScalePercent,
    });
    return { ...this.viewport };
  }

  public async close(): Promise<void> {
    this.hwnd = null;
    this.lastTargetChildHwnd = null;
    if (this.ownsProcess && this.childProcess) {
      if (!this.childProcess.killed) {
        this.childProcess.kill();
      }
      this.childProcess = null;
      this.ownsProcess = false;
    }
    await this.bridge.close();
  }
}
