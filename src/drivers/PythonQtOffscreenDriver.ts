import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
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
import { getPackageScriptPath, resolvePythonExecutable } from './windowsRuntime.js';

interface HarnessResponse<T> {
  readonly id: number | null;
  readonly ok: boolean;
  readonly result?: T;
  readonly error?: string;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface HarnessViewportResult {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
}

interface HarnessCaptureResult {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly pngBase64: string;
}

export class PythonQtOffscreenDriver implements BlindfoldDriver {
  public readonly kind = 'python-qt' as const;

  private child: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private viewport: ResolvedViewport = resolveViewportSpec('desktop1080p');
  private launched = false;

  private async startServer(pythonPath?: string, extraEnv?: Readonly<Record<string, string | undefined>>): Promise<void> {
    if (this.child && !this.child.killed) {
      return;
    }

    const py = resolvePythonExecutable(pythonPath);
    const harnessScript = getPackageScriptPath('qt_blind_harness.py');
    const args =
      py.command === 'py'
        ? ['-3', '-B', harnessScript, '--server']
        : ['-B', harnessScript, '--server'];

    const mergedEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...process.env, ...extraEnv })) {
      if (typeof v === 'string') {
        mergedEnv[k] = v;
      }
    }
    mergedEnv['QT_QPA_PLATFORM'] = 'offscreen';

    const child = spawn(py.command, args, {
      env: mergedEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.child = child;
    this.rl = readline.createInterface({ input: child.stdout });

    let stderrTail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2048);
    });

    this.rl.on('line', (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed: HarnessResponse<unknown>;
      try {
        parsed = JSON.parse(trimmed) as HarnessResponse<unknown>;
      } catch {
        return;
      }
      if (typeof parsed.id !== 'number') return;
      const entry = this.pending.get(parsed.id);
      if (!entry) return;
      this.pending.delete(parsed.id);
      clearTimeout(entry.timer);
      if (parsed.ok) {
        entry.resolve(parsed.result);
      } else {
        entry.reject(
          new BlindfoldError(
            'ERR_DRIVER_ERROR',
            `qt_blind_harness error: ${parsed.error ?? 'unknown error'}`,
          ),
        );
      }
    });

    child.on('exit', (code) => {
      const msg = `qt_blind_harness exited unexpectedly (code=${String(code)})${stderrTail ? `: ${stderrTail}` : ''}`;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new BlindfoldError('ERR_DRIVER_ERROR', msg));
        this.pending.delete(id);
      }
      this.child = null;
      this.launched = false;
      this.rl?.close();
      this.rl = null;
    });

    await this.call<{ pong: boolean }>('ping', {}, 5000);
  }

  private async call<T>(
    cmd: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15000,
  ): Promise<T> {
    if (!this.child || this.child.killed) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'PythonQtOffscreenDriver harness process is not running.',
      );
    }

    const child = this.child;
    const id = this.nextId++;
    const payload = JSON.stringify({ id, cmd, params });

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new BlindfoldError(
            'ERR_DRIVER_ERROR',
            `qt_blind_harness command "${cmd}" timed out after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
        timer,
      });

      child.stdin.write(`${payload}\n`, 'utf8', (err) => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            this.pending.delete(id);
            clearTimeout(entry.timer);
            reject(
              new BlindfoldError(
                'ERR_DRIVER_ERROR',
                `Failed writing to qt_blind_harness stdin: ${err.message}`,
              ),
            );
          }
        }
      });
    });
  }

  private requireLaunched(): void {
    if (!this.launched || !this.child || this.child.killed) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'PythonQtOffscreenDriver has no active GUI app.',
      );
    }
  }

  public async launch(options: DriverLaunchOptions): Promise<void> {
    await this.close();

    if (!options.scriptPath || options.scriptPath.trim().length === 0) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'PythonQtOffscreenDriver.launch requires scriptPath.',
      );
    }

    this.viewport = resolveViewportSpec(options.viewport ?? 'win150');
    await this.startServer(options.pythonPath, options.env);

    const launchRes = await this.call<HarnessViewportResult & { toolkit: string }>(
      'launch',
      {
        scriptPath: options.scriptPath,
        ...(options.appFactory ? { appFactory: options.appFactory } : {}),
        ...(options.toolkit ? { toolkit: options.toolkit } : {}),
        width: this.viewport.width,
        height: this.viewport.height,
        scaleFactor: this.viewport.scaleFactor,
      },
      options.startupTimeoutMs ?? 15000,
    );

    this.launched = true;
    this.viewport = resolveViewportSpec({
      width: launchRes.width,
      height: launchRes.height,
      scaleFactor: launchRes.scaleFactor,
      dpiScalePercent: launchRes.dpiScalePercent,
    });
  }

  public async attach(_options: DriverAttachOptions): Promise<void> {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      'PythonQtOffscreenDriver runs scripts in isolated offscreen harness mode; use launch({ scriptPath }) or Win32HwndDriver.attach for live Windows HWNDs.',
    );
  }

  public async captureRgbaFrame(): Promise<CapturedFrame> {
    this.requireLaunched();
    const res = await this.call<HarnessCaptureResult>('capture', {});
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
    this.requireLaunched();
    await this.call('click', {
      x,
      y,
      button: opts.button ?? 'left',
      clickCount: opts.clickCount ?? 1,
      delayMs: opts.delayMs ?? 10,
    });
  }

  public async dispatchDoubleClick(x: number, y: number): Promise<void> {
    this.requireLaunched();
    await this.call('double_click', { x, y });
  }

  public async dispatchRightClick(
    x: number,
    y: number,
    delayMs = 12,
  ): Promise<void> {
    this.requireLaunched();
    await this.call('right_click', { x, y, delayMs });
  }

  public async dispatchFlickRight(
    x: number,
    y: number,
    direction: FlickDirection,
    distancePx = 24,
    durationMs = 120,
  ): Promise<void> {
    this.requireLaunched();
    const { clampedDurationMs } = resolveFlickVector(
      direction,
      distancePx,
      durationMs,
    );
    await this.call('flick_right', {
      x,
      y,
      direction,
      distancePx,
      durationMs: clampedDurationMs,
    });
  }

  public async dispatchHoldAb(
    x: number,
    y: number,
    durationMs = 250,
  ): Promise<CapturedFrame> {
    this.requireLaunched();
    const holdMs = Math.max(10, Math.round(durationMs));
    const res = await this.call<HarnessCaptureResult>(
      'hold_ab',
      { x, y, durationMs: holdMs },
      Math.max(15000, holdMs + 10000),
    );
    const pngBuffer = Buffer.from(res.pngBase64, 'base64');
    return decodePngToRgba(pngBuffer, {
      scaleFactor: res.scaleFactor,
      dpiScalePercent: res.dpiScalePercent,
    });
  }

  public async dispatchDrag(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    steps = 10,
  ): Promise<void> {
    this.requireLaunched();
    await this.call('drag', { fromX, fromY, toX, toY, steps });
  }

  public async dispatchType(text: string): Promise<void> {
    this.requireLaunched();
    await this.call('type', { text });
  }

  public async dispatchKey(
    key: string,
    modifiers: readonly KeyModifier[] = [],
  ): Promise<void> {
    this.requireLaunched();
    await this.call('key', { key, modifiers });
  }

  public async dispatchScroll(
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): Promise<void> {
    this.requireLaunched();
    await this.call('scroll', { x, y, deltaX, deltaY });
  }

  public async resizeViewport(spec: ViewportSpec): Promise<ResolvedViewport> {
    this.requireLaunched();
    const next = resolveViewportSpec(spec);
    const updated = await this.call<HarnessViewportResult>('resize', {
      width: next.width,
      height: next.height,
      scaleFactor: next.scaleFactor,
    });
    this.viewport = resolveViewportSpec({
      width: updated.width,
      height: updated.height,
      scaleFactor: updated.scaleFactor,
      dpiScalePercent: updated.dpiScalePercent,
      label: next.label,
    });
    return { ...this.viewport };
  }

  public async getViewport(): Promise<ResolvedViewport> {
    this.requireLaunched();
    const info = await this.call<HarnessViewportResult>('get_viewport', {});
    this.viewport = resolveViewportSpec({
      width: info.width,
      height: info.height,
      scaleFactor: info.scaleFactor,
      dpiScalePercent: info.dpiScalePercent,
    });
    return { ...this.viewport };
  }

  public async close(): Promise<void> {
    this.launched = false;
    if (!this.child) {
      return;
    }
    const child = this.child;
    try {
      await this.call('shutdown', {}, 1500);
    } catch {
      // Fall back to process kill.
    }
    if (!child.killed) {
      child.kill();
    }
    this.rl?.close();
    this.rl = null;
    this.child = null;
  }
}
