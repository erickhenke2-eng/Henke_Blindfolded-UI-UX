import { PNG } from 'pngjs';
import { BlindfoldError } from '../types.js';

export interface WindowsDpiPreset {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly label: string;
}

export const WINDOWS_DPI_PRESETS = {
  desktop1080p: {
    width: 1920,
    height: 1080,
    scaleFactor: 1.0,
    dpiScalePercent: 100,
    label: '1920x1080 @ 100%',
  },
  win125: {
    width: 1536,
    height: 864,
    scaleFactor: 1.25,
    dpiScalePercent: 125,
    label: '1536x864 @ 125%',
  },
  laptop768p: {
    width: 1366,
    height: 768,
    scaleFactor: 1.0,
    dpiScalePercent: 100,
    label: '1366x768 @ 100%',
  },
  win150: {
    width: 1280,
    height: 720,
    scaleFactor: 1.5,
    dpiScalePercent: 150,
    label: '1280x720 @ 150%',
  },
} as const satisfies Record<string, WindowsDpiPreset>;

export type WindowsDpiPresetName = keyof typeof WINDOWS_DPI_PRESETS;

export type ViewportSpec =
  | WindowsDpiPresetName
  | { readonly preset: WindowsDpiPresetName }
  | {
      readonly width: number;
      readonly height: number;
      readonly scaleFactor?: number;
      readonly dpiScalePercent?: number;
      readonly label?: string;
    };

export interface ResolvedViewport {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly label: string;
}

export type DriverKind =
  | 'web-playwright'
  | 'webview2-cdp'
  | 'python-qt'
  | 'win32-hwnd';

export type MouseButton = 'left' | 'right' | 'middle';

export type FlickDirection = 'up' | 'right' | 'down' | 'left';

export type KeyModifier = 'Alt' | 'Control' | 'Meta' | 'Shift';

export interface ClickOptions {
  readonly button?: MouseButton;
  readonly clickCount?: number;
  readonly delayMs?: number;
}

export interface CapturedFrame {
  readonly pngBuffer: Buffer;
  readonly rgba: Buffer;
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly dpiScalePercent: number;
  readonly timestampIso: string;
}

export interface DriverLaunchOptions {
  readonly url?: string;
  readonly executablePath?: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly scriptPath?: string;
  readonly appFactory?: string;
  readonly toolkit?: 'pyside6' | 'pyqt6' | 'tkinter';
  readonly pythonPath?: string;
  readonly headless?: boolean;
  readonly channel?: 'chrome' | 'msedge' | 'chromium';
  readonly viewport?: ViewportSpec;
  readonly startupTimeoutMs?: number;
  readonly titleContains?: string;
  readonly processName?: string;
  readonly userDataDir?: string;
}

export interface DriverAttachOptions {
  readonly url?: string;
  readonly cdpUrl?: string;
  readonly cdpPort?: number;
  readonly hwnd?: number;
  readonly pid?: number;
  readonly processName?: string;
  readonly titleContains?: string;
  readonly viewport?: ViewportSpec;
  readonly timeoutMs?: number;
}

export interface BlindfoldDriver {
  readonly kind: DriverKind;
  launch(options: DriverLaunchOptions): Promise<void>;
  attach(options: DriverAttachOptions): Promise<void>;
  captureRgbaFrame(): Promise<CapturedFrame>;
  dispatchClick(x: number, y: number, opts?: ClickOptions): Promise<void>;
  dispatchDoubleClick(x: number, y: number): Promise<void>;
  dispatchRightClick(x: number, y: number, delayMs?: number): Promise<void>;
  dispatchFlickRight(
    x: number,
    y: number,
    direction: FlickDirection,
    distancePx?: number,
    durationMs?: number,
  ): Promise<void>;
  dispatchHoldAb(x: number, y: number, durationMs?: number): Promise<CapturedFrame>;
  dispatchDrag(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    steps?: number,
  ): Promise<void>;
  dispatchType(text: string): Promise<void>;
  dispatchKey(key: string, modifiers?: readonly KeyModifier[]): Promise<void>;
  dispatchScroll(
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): Promise<void>;
  resizeViewport(spec: ViewportSpec): Promise<ResolvedViewport>;
  getViewport(): Promise<ResolvedViewport>;
  close(): Promise<void>;
}

export function resolveViewportSpec(
  spec: ViewportSpec = 'desktop1080p',
): ResolvedViewport {
  if (typeof spec === 'string') {
    const preset = WINDOWS_DPI_PRESETS[spec];
    if (!preset) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Unknown Windows DPI preset: "${String(spec)}"`,
      );
    }
    return { ...preset };
  }

  if ('preset' in spec) {
    const preset = WINDOWS_DPI_PRESETS[spec.preset];
    if (!preset) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Unknown Windows DPI preset: "${String(spec.preset)}"`,
      );
    }
    return { ...preset };
  }

  const width = Math.round(spec.width);
  const height = Math.round(spec.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Invalid viewport dimensions: ${spec.width}x${spec.height}`,
    );
  }

  const scaleFactor =
    spec.scaleFactor !== undefined && spec.scaleFactor > 0
      ? spec.scaleFactor
      : spec.dpiScalePercent !== undefined && spec.dpiScalePercent > 0
        ? spec.dpiScalePercent / 100
        : 1.0;

  const dpiScalePercent =
    spec.dpiScalePercent !== undefined && spec.dpiScalePercent > 0
      ? Math.round(spec.dpiScalePercent)
      : Math.round(scaleFactor * 100);

  return {
    width,
    height,
    scaleFactor,
    dpiScalePercent,
    label: spec.label ?? `${width}x${height} @ ${dpiScalePercent}%`,
  };
}

export interface DecodePngMetadata {
  readonly scaleFactor?: number;
  readonly dpiScalePercent?: number;
  readonly timestampIso?: string;
}

export function decodePngToRgba(
  pngBuffer: Buffer,
  meta: DecodePngMetadata = {},
): CapturedFrame {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'PNG buffer must be a non-empty Buffer.',
    );
  }

  let decoded: PNG;
  try {
    decoded = PNG.sync.read(pngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG frame: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (decoded.width <= 0 || decoded.height <= 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Decoded PNG has invalid dimensions: ${decoded.width}x${decoded.height}`,
    );
  }

  const scaleFactor =
    meta.scaleFactor !== undefined && meta.scaleFactor > 0
      ? meta.scaleFactor
      : 1.0;
  const dpiScalePercent =
    meta.dpiScalePercent !== undefined && meta.dpiScalePercent > 0
      ? Math.round(meta.dpiScalePercent)
      : Math.round(scaleFactor * 100);

  return {
    pngBuffer,
    rgba: Buffer.from(decoded.data),
    width: decoded.width,
    height: decoded.height,
    scaleFactor,
    dpiScalePercent,
    timestampIso: meta.timestampIso ?? new Date().toISOString(),
  };
}

export function resolveFlickVector(
  direction: FlickDirection,
  distancePx = 24,
  durationMs = 120,
): { readonly dx: number; readonly dy: number; readonly clampedDurationMs: number } {
  const dist = Number.isFinite(distancePx) && distancePx > 0 ? distancePx : 24;
  const clampedDurationMs = Math.min(
    180,
    Math.max(20, Number.isFinite(durationMs) ? Math.round(durationMs) : 120),
  );
  switch (direction) {
    case 'up':
      return { dx: 0, dy: -dist, clampedDurationMs };
    case 'right':
      return { dx: dist, dy: 0, clampedDurationMs };
    case 'down':
      return { dx: 0, dy: dist, clampedDurationMs };
    case 'left':
      return { dx: -dist, dy: 0, clampedDurationMs };
    default:
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Invalid flick direction "${String(direction)}". Expected up|right|down|left.`,
      );
  }
}
