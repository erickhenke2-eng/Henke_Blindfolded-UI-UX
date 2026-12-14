import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  BlindfoldError,
  type LoopClickEvent,
  type LoopDetectionResult,
  type LoopDetectorState,
  type PixelDiffReport,
} from '../types.js';

const CHANNEL_NOISE_THRESHOLD = 6;
const DEAD_CLICK_PERCENT_THRESHOLD = 0.05;
const SPATIAL_LOOP_RADIUS_PX = 48;
const SPATIAL_LOOP_CHANGE_THRESHOLD = 0.5;
const DHASH_OSCILLATION_MAX_DISTANCE = 3;

function decodePng(buffer: Buffer, label: string): PNG {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `${label} must be a non-empty PNG Buffer.`,
    );
  }
  let png: PNG;
  try {
    png = PNG.sync.read(buffer);
  } catch (err) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Failed to decode ${label} PNG: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (png.width <= 0 || png.height <= 0) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Invalid ${label} PNG dimensions: ${png.width}x${png.height}`,
    );
  }
  return png;
}

function sampleLuminanceGrid9x8(png: PNG): number[][] {
  const targetW = 9;
  const targetH = 8;
  const srcW = png.width;
  const srcH = png.height;

  // Precompute luminance array [0..255]
  const lum = new Float64Array(srcW * srcH);
  for (let i = 0; i < srcW * srcH; i++) {
    const idx = i * 4;
    const r = png.data[idx] ?? 0;
    const g = png.data[idx + 1] ?? 0;
    const b = png.data[idx + 2] ?? 0;
    const a = (png.data[idx + 3] ?? 255) / 255;
    lum[i] = (0.299 * r + 0.587 * g + 0.114 * b) * a;
  }

  const grid: number[][] = [];
  for (let ty = 0; ty < targetH; ty++) {
    const row: number[] = [];
    const yStart = (ty * srcH) / targetH;
    const yEnd = ((ty + 1) * srcH) / targetH;

    for (let tx = 0; tx < targetW; tx++) {
      const xStart = (tx * srcW) / targetW;
      const xEnd = ((tx + 1) * srcW) / targetW;

      if (srcW >= targetW && srcH >= targetH) {
        // Area downsample
        const iy0 = Math.floor(yStart);
        const iy1 = Math.min(srcH - 1, Math.floor(yEnd - 1e-9));
        const ix0 = Math.floor(xStart);
        const ix1 = Math.min(srcW - 1, Math.floor(xEnd - 1e-9));

        let weightedSum = 0;
        let totalWeight = 0;
        for (let sy = iy0; sy <= iy1; sy++) {
          const wy = Math.min(yEnd, sy + 1) - Math.max(yStart, sy);
          if (wy <= 0) continue;
          for (let sx = ix0; sx <= ix1; sx++) {
            const wx = Math.min(xEnd, sx + 1) - Math.max(xStart, sx);
            if (wx <= 0) continue;
            const w = wx * wy;
            weightedSum += (lum[sy * srcW + sx] ?? 0) * w;
            totalWeight += w;
          }
        }
        row.push(totalWeight > 0 ? weightedSum / totalWeight : 0);
      } else {
        // Bilinear fallback for tiny images (< 9x8)
        const sx = ((tx + 0.5) * srcW) / targetW - 0.5;
        const sy = ((ty + 0.5) * srcH) / targetH - 0.5;
        const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
        const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
        const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
        const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
        const fx = Math.max(0, sx - x0);
        const fy = Math.max(0, sy - y0);

        const v00 = lum[y0 * srcW + x0] ?? 0;
        const v10 = lum[y0 * srcW + x1] ?? 0;
        const v01 = lum[y1 * srcW + x0] ?? 0;
        const v11 = lum[y1 * srcW + x1] ?? 0;
        const top = v00 * (1 - fx) + v10 * fx;
        const bottom = v01 * (1 - fx) + v11 * fx;
        row.push(top * (1 - fy) + bottom * fy);
      }
    }
    grid.push(row);
  }

  return grid;
}

export function computeDHash64(pngBuffer: Buffer): string {
  const png = decodePng(pngBuffer, 'dHash input');
  const grid = sampleLuminanceGrid9x8(png);
  let hash = 0n;

  for (let y = 0; y < 8; y++) {
    const row = grid[y];
    if (!row) continue;
    for (let x = 0; x < 8; x++) {
      const left = row[x] ?? 0;
      const right = row[x + 1] ?? 0;
      const bitIndex = BigInt(y * 8 + x);
      if (left > right) {
        hash |= 1n << bitIndex;
      }
    }
  }

  return hash.toString(16).padStart(16, '0');
}

export function hammingDistance64(hashA: string, hashB: string): number {
  if (!/^[0-9a-f]{16}$/i.test(hashA) || !/^[0-9a-f]{16}$/i.test(hashB)) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Invalid 64-bit hex dHash values: "${hashA}", "${hashB}"`,
    );
  }
  let xor = BigInt(`0x${hashA}`) ^ BigInt(`0x${hashB}`);
  let count = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    count++;
  }
  return count;
}

export function compareFrames(
  beforePng: Buffer,
  afterPng: Buffer,
): PixelDiffReport {
  const before = decodePng(beforePng, 'beforePng');
  const after = decodePng(afterPng, 'afterPng');

  if (before.width !== after.width || before.height !== after.height) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Frame dimensions mismatch: before=${before.width}x${before.height}, after=${after.width}x${after.height}`,
    );
  }

  const width = before.width;
  const height = before.height;
  const totalPixels = width * height;

  const cellTotals: number[][] = Array.from({ length: 16 }, () =>
    Array.from({ length: 16 }, () => 0),
  );
  const cellChanged: number[][] = Array.from({ length: 16 }, () =>
    Array.from({ length: 16 }, () => 0),
  );

  let sumSq = 0;
  let changedPixels = 0;

  for (let y = 0; y < height; y++) {
    const cellY = Math.min(15, Math.floor((y * 16) / height));
    const totRow = cellTotals[cellY]!;
    const chgRow = cellChanged[cellY]!;

    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const dr = Math.abs((before.data[idx] ?? 0) - (after.data[idx] ?? 0));
      const dg = Math.abs(
        (before.data[idx + 1] ?? 0) - (after.data[idx + 1] ?? 0),
      );
      const db = Math.abs(
        (before.data[idx + 2] ?? 0) - (after.data[idx + 2] ?? 0),
      );
      const da = Math.abs(
        (before.data[idx + 3] ?? 0) - (after.data[idx + 3] ?? 0),
      );

      sumSq += dr * dr + dg * dg + db * db + da * da;

      const cellX = Math.min(15, Math.floor((x * 16) / width));
      totRow[cellX] = (totRow[cellX] ?? 0) + 1;

      if (Math.max(dr, dg, db, da) > CHANNEL_NOISE_THRESHOLD) {
        changedPixels++;
        chgRow[cellX] = (chgRow[cellX] ?? 0) + 1;
      }
    }
  }

  const rmse = Math.sqrt(sumSq / (totalPixels * 4));
  const normalizedRmse = rmse / 255;
  const changedPixelPercent = (changedPixels / totalPixels) * 100;

  const grid16x16: number[][] = cellTotals.map((totRow, r) =>
    totRow.map((total, c) => {
      const chg = cellChanged[r]?.[c] ?? 0;
      return total > 0 ? Number(((chg / total) * 100).toFixed(4)) : 0;
    }),
  );

  const beforeDHash = computeDHash64(beforePng);
  const afterDHash = computeDHash64(afterPng);
  const dHashDistance = hammingDistance64(beforeDHash, afterDHash);
  const deadClickDetected = changedPixelPercent < DEAD_CLICK_PERCENT_THRESHOLD;

  return {
    width,
    height,
    totalPixels,
    changedPixels,
    changedPixelPercent,
    rmse,
    normalizedRmse,
    grid16x16,
    beforeDHash,
    afterDHash,
    dHashDistance,
    deadClickDetected,
    flags: deadClickDetected ? ['DEAD_CLICK_DETECTED'] : [],
  };
}

function areClicksWithinRadius(
  points: readonly LoopClickEvent[],
  radiusPx: number,
): boolean {
  if (points.length < 3) {
    return false;
  }
  // True if there exists an anchor point among the clicks such that every
  // click in the group lies within Euclidean distance <= radiusPx of it.
  return points.some((anchor) =>
    points.every(
      (p) => Math.hypot(p.x - anchor.x, p.y - anchor.y) <= radiusPx,
    ),
  );
}

function hasSpatialClusterLoop(clickEvents: readonly LoopClickEvent[]): boolean {
  const recentWindow = clickEvents.slice(-5);
  const lowChangeClicks = recentWindow.filter(
    (c) => c.changedPixelPercent < SPATIAL_LOOP_CHANGE_THRESHOLD,
  );
  if (lowChangeClicks.length < 3) {
    return false;
  }

  // Check every triplet of low-change clicks in the recent window.
  for (let i = 0; i < lowChangeClicks.length; i++) {
    for (let j = i + 1; j < lowChangeClicks.length; j++) {
      for (let k = j + 1; k < lowChangeClicks.length; k++) {
        const p1 = lowChangeClicks[i]!;
        const p2 = lowChangeClicks[j]!;
        const p3 = lowChangeClicks[k]!;
        if (areClicksWithinRadius([p1, p2, p3], SPATIAL_LOOP_RADIUS_PX)) {
          return true;
        }
      }
    }
  }
  return false;
}

function hasStateOscillationLoop(hashes: readonly string[]): boolean {
  if (hashes.length < 4) {
    return false;
  }
  const last4 = hashes.slice(-4);
  const clusters: string[] = [];
  const assignments: number[] = [];

  for (const h of last4) {
    let matchedIdx = -1;
    for (let c = 0; c < clusters.length; c++) {
      if (
        hammingDistance64(h, clusters[c]!) <= DHASH_OSCILLATION_MAX_DISTANCE
      ) {
        matchedIdx = c;
        break;
      }
    }
    if (matchedIdx === -1) {
      clusters.push(h);
      assignments.push(clusters.length - 1);
    } else {
      assignments.push(matchedIdx);
    }
  }

  if (clusters.length > 2) {
    return false;
  }

  // Ensure the 4th state revisited an earlier cluster rather than escaping
  // from state A into a brand new state B (e.g., A -> A -> A -> B is progress).
  const lastCluster = assignments[3];
  const earlierMatch =
    assignments[0] === lastCluster ||
    assignments[1] === lastCluster ||
    assignments[2] === lastCluster;
  return earlierMatch;
}

export class LoopDetector {
  private clickEvents: LoopClickEvent[] = [];
  private postActionHashes: string[] = [];

  constructor(initialState?: LoopDetectorState) {
    if (initialState) {
      this.clickEvents = [...initialState.clickEvents];
      this.postActionHashes = [...initialState.postActionHashes];
    }
  }

  public static load(filePath: string): LoopDetector {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return new LoopDetector();
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    const parsed = JSON.parse(raw) as LoopDetectorState;
    return new LoopDetector({
      clickEvents: Array.isArray(parsed.clickEvents) ? parsed.clickEvents : [],
      postActionHashes: Array.isArray(parsed.postActionHashes)
        ? parsed.postActionHashes
        : [],
    });
  }

  public save(filePath: string): void {
    const resolved = path.resolve(filePath);
    const dir = path.dirname(resolved);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = path.join(
      dir,
      `${path.basename(resolved)}.${process.pid}.${crypto.randomUUID()}.tmp`,
    );
    fs.writeFileSync(
      tmpPath,
      `${JSON.stringify(this.getState(), null, 2)}\n`,
      'utf8',
    );
    fs.renameSync(tmpPath, resolved);
  }

  public getState(): LoopDetectorState {
    return {
      clickEvents: [...this.clickEvents],
      postActionHashes: [...this.postActionHashes],
    };
  }

  public recordClick(event: LoopClickEvent): LoopDetectionResult {
    this.clickEvents.push({
      ...event,
      timestamp: event.timestamp ?? new Date().toISOString(),
    });
    this.postActionHashes.push(event.afterDHash);
    return this.evaluate();
  }

  public recordPostActionHash(afterDHash: string): LoopDetectionResult {
    this.postActionHashes.push(afterDHash);
    return this.evaluate();
  }

  public evaluate(): LoopDetectionResult {
    if (hasSpatialClusterLoop(this.clickEvents)) {
      return {
        uxTrapLoopDetected: true,
        reason: 'spatial_cluster',
        flags: ['UX_TRAP_LOOP_DETECTED'],
        details:
          '3 recent clicks fell within <= 48px Euclidean radius with < 0.5% pixel change.',
      };
    }

    if (hasStateOscillationLoop(this.postActionHashes)) {
      return {
        uxTrapLoopDetected: true,
        reason: 'state_oscillation',
        flags: ['UX_TRAP_LOOP_DETECTED'],
        details:
          '4 consecutive post-action states oscillated across <= 2 perceptual dHash clusters (hammingDistance <= 3).',
      };
    }

    return {
      uxTrapLoopDetected: false,
      reason: null,
      flags: [],
    };
  }
}
