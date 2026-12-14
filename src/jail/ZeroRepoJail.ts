import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  BlindfoldError,
  type CleanRoomOptions,
  type CleanRoomSession,
  type CoordinateRulerOptions,
  type CoordinateRulerResult,
  type RgbaColor,
} from '../types.js';
import {
  drawLineH,
  drawLineV,
  drawRectFilled,
  drawTextOnPng,
  measureTextWidth,
} from '../utils/bitmapFont.js';

const REPO_MARKERS = [
  '.git',
  'src',
  'package.json',
  'Cargo.toml',
  'pyproject.toml',
] as const;

const SESSION_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

const FORBIDDEN_EXACT_KEYS = new Set([
  'dom',
  'domsnapshot',
  'domtree',
  'html',
  'innerhtml',
  'outerhtml',
  'markup',
  'css',
  'cssrules',
  'stylesheet',
  'stylesheets',
  'computedstyle',
  'computedstyles',
  'inlinestyle',
  'console',
  'consolelog',
  'consolelogs',
  'consolemessages',
  'pageerrors',
  'selector',
  'selectors',
  'cssselector',
  'testid',
  'datatestid',
  'xpath',
  'aria',
  'arialabel',
  'ariarole',
  'ariatree',
  'accessibility',
  'accessibilitytree',
  'axtree',
  'windowtitle',
  'internaltitle',
  'pagetitle',
  'documenttitle',
  'sourcepath',
  'sourcepaths',
  'sourcefile',
  'filepath',
  'repopath',
  'repodir',
  'stacktrace',
  'sourcemap',
]);

const FORBIDDEN_PREFIXES = [
  'dom',
  'html',
  'css',
  'xpath',
  'aria',
  'selector',
  'console',
];

const FORBIDDEN_SUFFIXES = [
  'html',
  'selector',
  'selectors',
  'xpath',
  'sourcepath',
  'sourcepaths',
  'windowtitle',
  'internaltitle',
];

const RULER_BG: RgbaColor = { r: 22, g: 24, b: 29, a: 255 };
const RULER_BORDER: RgbaColor = { r: 82, g: 92, b: 108, a: 255 };
const RULER_MINOR_TICK: RgbaColor = { r: 120, g: 132, b: 150, a: 255 };
const RULER_MAJOR_TICK: RgbaColor = { r: 215, g: 224, b: 238, a: 255 };
const RULER_TEXT: RgbaColor = { r: 230, g: 236, b: 245, a: 255 };
const RULER_ORIGIN_TEXT: RgbaColor = { r: 140, g: 190, b: 255, a: 255 };

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathInsideOrEqual(candidate: string, root: string): boolean {
  const normCandidate = normalizePathForCompare(candidate);
  const normRoot = normalizePathForCompare(root);
  if (normCandidate === normRoot) {
    return true;
  }
  const rel = path.relative(normRoot, normCandidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

function isForbiddenFieldKey(key: string): boolean {
  const norm = normalizeKey(key);
  if (FORBIDDEN_EXACT_KEYS.has(norm)) {
    return true;
  }
  for (const prefix of FORBIDDEN_PREFIXES) {
    if (norm.startsWith(prefix) && norm.length > prefix.length) {
      return true;
    }
  }
  for (const suffix of FORBIDDEN_SUFFIXES) {
    if (norm.endsWith(suffix) && norm.length > suffix.length) {
      return true;
    }
  }
  return false;
}

export function stripHtmlMarkup(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '');
}

export function sanitizeAgentResponse<T>(
  input: T,
  seen: WeakSet<object> = new WeakSet(),
): T {
  if (input === null || input === undefined) {
    return input;
  }
  if (typeof input === 'string') {
    return stripHtmlMarkup(input) as T;
  }
  if (typeof input !== 'object') {
    return input;
  }
  if (Buffer.isBuffer(input)) {
    return input;
  }
  if (input instanceof Date) {
    return input;
  }
  if (seen.has(input)) {
    return undefined as unknown as T;
  }
  seen.add(input);

  if (Array.isArray(input)) {
    const out: unknown[] = [];
    for (const item of input) {
      out.push(sanitizeAgentResponse(item, seen));
    }
    return out as unknown as T;
  }

  const record = input as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (isForbiddenFieldKey(key)) {
      continue;
    }
    cleaned[key] = sanitizeAgentResponse(value, seen);
  }
  return cleaned as T;
}

export function assertCleanRoomPath(
  targetPath: string,
  forbiddenRoots: readonly string[] = [],
): void {
  const resolvedTarget = path.resolve(targetPath);

  for (const root of forbiddenRoots) {
    if (root.trim().length === 0) {
      continue;
    }
    const resolvedRoot = path.resolve(root);
    if (
      isPathInsideOrEqual(resolvedTarget, resolvedRoot) ||
      isPathInsideOrEqual(resolvedRoot, resolvedTarget)
    ) {
      throw new BlindfoldError(
        'ERR_REPO_JAIL_VIOLATION',
        `Refusing to initialize blind clean room inside forbidden root: ${resolvedRoot}`,
        { targetPath: resolvedTarget, forbiddenRoot: resolvedRoot },
      );
    }
  }

  // Walk up the directory chain from resolvedTarget to filesystem root.
  let current = resolvedTarget;
  const fsRoot = path.parse(current).root;

  while (true) {
    if (path.basename(current) === 'src') {
      throw new BlindfoldError(
        'ERR_REPO_JAIL_VIOLATION',
        `Refusing to initialize blind clean room inside source directory: ${current}`,
        { targetPath: resolvedTarget, marker: 'src', ancestor: current },
      );
    }

    if (fs.existsSync(current)) {
      for (const marker of REPO_MARKERS) {
        const markerPath = path.join(current, marker);
        if (fs.existsSync(markerPath)) {
          throw new BlindfoldError(
            'ERR_REPO_JAIL_VIOLATION',
            `Refusing to initialize blind clean room inside repository tree (detected "${marker}" at ${current})`,
            { targetPath: resolvedTarget, marker, ancestor: current },
          );
        }
      }
    }

    if (current === fsRoot) {
      break;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
}

export function createCleanRoom(options: CleanRoomOptions): CleanRoomSession {
  const { sessionId, baseDir, forbiddenRoots = [] } = options;

  if (!SESSION_ID_REGEX.test(sessionId)) {
    throw new BlindfoldError(
      'ERR_SESSION_INVALID',
      `Invalid sessionId "${sessionId}". Must match ${SESSION_ID_REGEX.source}.`,
      { sessionId },
    );
  }

  const resolvedBaseDir = baseDir
    ? path.resolve(baseDir)
    : path.join(os.tmpdir(), 'henke-blindfold');
  const cleanRoomDir = path.join(resolvedBaseDir, sessionId);

  // Fail closed if cleanRoomDir or any ancestor is inside a source repo or forbidden root.
  assertCleanRoomPath(cleanRoomDir, forbiddenRoots);

  const framesDir = path.join(cleanRoomDir, 'frames');
  fs.mkdirSync(cleanRoomDir, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });

  return {
    sessionId,
    cleanRoomDir,
    framesDir,
    ledgerPath: path.join(cleanRoomDir, 'session-ledger.jsonl'),
    tokenStatePath: path.join(cleanRoomDir, 'token-state.json'),
    loopStatePath: path.join(cleanRoomDir, 'loop-state.json'),
    createdAt: new Date().toISOString(),
    status: 'active',
  };
}

export function renderCoordinateRulerPng(
  rawPngBuffer: Buffer,
  options: CoordinateRulerOptions = {},
): CoordinateRulerResult {
  if (!Buffer.isBuffer(rawPngBuffer) || rawPngBuffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      'rawPngBuffer must be a non-empty PNG Buffer.',
    );
  }

  let srcPng: PNG;
  try {
    srcPng = PNG.sync.read(rawPngBuffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode PNG buffer: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (srcPng.width <= 0 || srcPng.height <= 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Invalid PNG dimensions: ${srcPng.width}x${srcPng.height}`,
    );
  }

  const topMargin = options.topMargin ?? 28;
  const leftMargin = options.leftMargin ?? 28;
  const rightMargin = options.rightMargin ?? 8;
  const bottomMargin = options.bottomMargin ?? 8;
  const minorTickStep = Math.max(10, options.minorTickStep ?? 50);
  const majorTickStep = Math.max(minorTickStep, options.majorTickStep ?? 100);

  const appWidth = srcPng.width;
  const appHeight = srcPng.height;
  const offsetX = leftMargin;
  const offsetY = topMargin;
  const totalWidth = leftMargin + appWidth + rightMargin;
  const totalHeight = topMargin + appHeight + bottomMargin;

  const outPng = new PNG({ width: totalWidth, height: totalHeight });

  // Fill entire frame with ruler background color.
  drawRectFilled(outPng, 0, 0, totalWidth, totalHeight, RULER_BG);

  // Copy every app pixel verbatim without altering a single pixel.
  for (let y = 0; y < appHeight; y++) {
    const srcRowStart = y * appWidth * 4;
    const dstRowStart = ((offsetY + y) * totalWidth + offsetX) * 4;
    srcPng.data.copy(outPng.data, dstRowStart, srcRowStart, srcRowStart + appWidth * 4);
  }

  // Draw 1px exterior border around app viewport (strictly outside app image bounds).
  drawLineH(outPng, offsetX - 1, offsetX + appWidth, offsetY - 1, RULER_BORDER);
  drawLineH(
    outPng,
    offsetX - 1,
    offsetX + appWidth,
    offsetY + appHeight,
    RULER_BORDER,
  );
  drawLineV(outPng, offsetX - 1, offsetY - 1, offsetY + appHeight, RULER_BORDER);
  drawLineV(
    outPng,
    offsetX + appWidth,
    offsetY - 1,
    offsetY + appHeight,
    RULER_BORDER,
  );

  // Corner origin tag.
  drawTextOnPng(outPng, 'XY', 6, 10, RULER_ORIGIN_TEXT, 1, 1);

  // Top X-axis ticks & labels anchored at app origin (0, 0).
  for (let appX = 0; appX < appWidth; appX += minorTickStep) {
    const isMajor = appX % majorTickStep === 0;
    const px = offsetX + appX;
    const tickHeight = isMajor ? 10 : 5;
    drawLineV(
      outPng,
      px,
      topMargin - tickHeight,
      topMargin - 1,
      isMajor ? RULER_MAJOR_TICK : RULER_MINOR_TICK,
    );

    if (isMajor) {
      const label = String(appX);
      const labelW = measureTextWidth(label, 1, 1);
      const labelX = Math.min(
        Math.max(offsetX, px + 2),
        Math.max(offsetX, totalWidth - labelW - 2),
      );
      drawTextOnPng(outPng, label, labelX, 6, RULER_TEXT, 1, 1);
    }
  }

  // Left Y-axis ticks & labels anchored at app origin (0, 0).
  for (let appY = 0; appY < appHeight; appY += minorTickStep) {
    const isMajor = appY % majorTickStep === 0;
    const py = offsetY + appY;
    const tickWidth = isMajor ? 8 : 4;
    drawLineH(
      outPng,
      leftMargin - tickWidth,
      leftMargin - 1,
      py,
      isMajor ? RULER_MAJOR_TICK : RULER_MINOR_TICK,
    );

    if (isMajor) {
      const label = String(appY);
      const spacing = label.length >= 4 ? 0 : 1;
      const labelW = measureTextWidth(label, 1, spacing);
      const labelX = Math.max(1, leftMargin - tickWidth - labelW - 2);
      const labelY = Math.min(
        Math.max(offsetY, py + 2),
        Math.max(offsetY, offsetY + appHeight - 8),
      );
      drawTextOnPng(outPng, label, labelX, labelY, RULER_TEXT, 1, spacing);
    }
  }

  return {
    pngBuffer: PNG.sync.write(outPng),
    appWidth,
    appHeight,
    totalWidth,
    totalHeight,
    offsetX,
    offsetY,
  };
}

export class ZeroRepoJail {
  public static createCleanRoom = createCleanRoom;
  public static assertCleanRoomPath = assertCleanRoomPath;
  public static sanitizeAgentResponse = sanitizeAgentResponse;
  public static renderCoordinateRulerPng = renderCoordinateRulerPng;
}
