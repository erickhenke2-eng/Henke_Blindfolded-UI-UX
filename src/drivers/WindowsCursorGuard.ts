import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { BlindfoldError } from '../types.js';
import { getPackageScriptPath, resolvePythonExecutable } from './windowsRuntime.js';

const execFileAsync = promisify(execFile);

export interface CursorPoint {
  readonly x: number;
  readonly y: number;
}

export interface WindowRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface Win32WindowInfo {
  readonly hwnd: number;
  readonly pid: number;
  readonly windowRect: WindowRect;
  readonly extendedFrameBounds: WindowRect;
  readonly clientRect: {
    readonly width: number;
    readonly height: number;
    readonly screenX: number;
    readonly screenY: number;
  };
  readonly dpi: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
}

export interface Win32FindWindowQuery {
  readonly hwnd?: number;
  readonly pid?: number;
  readonly processName?: string;
  readonly titleContains?: string;
  readonly includeInvisible?: boolean;
}

export interface Win32FindWindowResult {
  readonly found: boolean;
  readonly hwnd: number | null;
  readonly pid: number | null;
}

export interface Win32CaptureResult {
  readonly width: number;
  readonly height: number;
  readonly dpi: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly pngBase64: string;
}

interface BridgeResponse<T> {
  readonly id: number | string | null;
  readonly ok: boolean;
  readonly result?: T;
  readonly error?: string;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

export class Win32BridgeClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly pythonPath?: string;

  constructor(pythonPath?: string) {
    if (pythonPath !== undefined) {
      this.pythonPath = pythonPath;
    }
  }

  public async start(): Promise<void> {
    if (this.child && !this.child.killed) {
      return;
    }

    const py = resolvePythonExecutable(this.pythonPath);
    const bridgeScript = getPackageScriptPath('win32_bridge.py');
    const baseArgs =
      py.command === 'py'
        ? ['-3', '-B', bridgeScript, '--server']
        : ['-B', bridgeScript, '--server'];

    const child = spawn(py.command, baseArgs, {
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
      let parsed: BridgeResponse<unknown>;
      try {
        parsed = JSON.parse(trimmed) as BridgeResponse<unknown>;
      } catch {
        return;
      }
      if (typeof parsed.id !== 'number') {
        return;
      }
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
            `win32_bridge error: ${parsed.error ?? 'unknown error'}`,
          ),
        );
      }
    });

    child.on('exit', (code) => {
      const msg = `win32_bridge exited unexpectedly (code=${String(code)})${stderrTail ? `: ${stderrTail}` : ''}`;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new BlindfoldError('ERR_DRIVER_ERROR', msg));
        this.pending.delete(id);
      }
      this.child = null;
      this.rl?.close();
      this.rl = null;
    });

    await this.call<{ pong: boolean }>('ping', {}, 5000);
  }

  public async call<T>(
    cmd: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15000,
  ): Promise<T> {
    if (!this.child || this.child.killed) {
      await this.start();
    }
    const child = this.child;
    if (!child) {
      throw new BlindfoldError('ERR_DRIVER_ERROR', 'win32_bridge process is not running.');
    }

    const id = this.nextId++;
    const payload = JSON.stringify({ id, cmd, params });

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new BlindfoldError(
            'ERR_DRIVER_ERROR',
            `win32_bridge command "${cmd}" timed out after ${timeoutMs}ms`,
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
          const pending = this.pending.get(id);
          if (pending) {
            this.pending.delete(id);
            clearTimeout(pending.timer);
            reject(
              new BlindfoldError(
                'ERR_DRIVER_ERROR',
                `Failed writing to win32_bridge stdin: ${err.message}`,
              ),
            );
          }
        }
      });
    });
  }

  public async close(): Promise<void> {
    if (!this.child) {
      return;
    }
    const child = this.child;
    try {
      await this.call('shutdown', {}, 1500);
    } catch {
      // Force kill below if shutdown command did not complete.
    }
    if (!child.killed) {
      child.kill();
    }
    this.rl?.close();
    this.rl = null;
    this.child = null;
  }

  public static async singleShot<T>(
    cmd: string,
    params: Record<string, unknown> = {},
    pythonPath?: string,
  ): Promise<T> {
    const py = resolvePythonExecutable(pythonPath);
    const bridgeScript = getPackageScriptPath('win32_bridge.py');
    const args = [
      ...(py.command === 'py' ? ['-3'] : []),
      '-B',
      bridgeScript,
      '--cmd',
      cmd,
      '--params',
      JSON.stringify(params),
    ];
    const { stdout } = await execFileAsync(py.command, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    });
    const parsed = JSON.parse(stdout.trim()) as BridgeResponse<T>;
    if (!parsed.ok || parsed.result === undefined) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `win32_bridge singleShot "${cmd}" failed: ${parsed.error ?? 'missing result'}`,
      );
    }
    return parsed.result;
  }
}

export class WindowsCursorGuard {
  private readonly bridge: Win32BridgeClient;
  private readonly ownsBridge: boolean;

  constructor(bridge?: Win32BridgeClient, pythonPath?: string) {
    if (bridge) {
      this.bridge = bridge;
      this.ownsBridge = false;
    } else {
      this.bridge = new Win32BridgeClient(pythonPath);
      this.ownsBridge = true;
    }
  }

  public async getCursorPos(): Promise<CursorPoint> {
    return await this.bridge.call<CursorPoint>('get_cursor_pos', {}, 5000);
  }

  public async assertCursorStatic<T>(
    label: string,
    operation: () => Promise<T>,
  ): Promise<{ result: T; before: CursorPoint; after: CursorPoint }> {
    const before = await this.getCursorPos();
    const result = await operation();
    const after = await this.getCursorPos();
    if (before.x !== after.x || before.y !== after.y) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `GOLDEN RULE OF THE MOUSE VIOLATED during "${label}": cursor moved from (${before.x},${before.y}) to (${after.x},${after.y})`,
        { label, before, after },
      );
    }
    return { result, before, after };
  }

  public async close(): Promise<void> {
    if (this.ownsBridge) {
      await this.bridge.close();
    }
  }
}
