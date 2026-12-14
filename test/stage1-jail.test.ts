import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BlindfoldError,
  CommitmentLedger,
  FrameTokenAuthority,
  GENESIS_PREV_HASH,
  LoopDetector,
  ZeroRepoJail,
  compareFrames,
  computeDHash64,
  hammingDistance64,
} from '../src/jail/index.js';

const tempDirsToCleanup: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirsToCleanup.push(dir);
  return dir;
}

function makeSolidPng(
  width: number,
  height: number,
  rgba: readonly [number, number, number, number],
): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    png.data[idx] = rgba[0];
    png.data[idx + 1] = rgba[1];
    png.data[idx + 2] = rgba[2];
    png.data[idx + 3] = rgba[3];
  }
  return PNG.sync.write(png);
}

function makeGradientPng(width: number, height: number, invert = false): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const base = Math.round(((x + y) / (width + height)) * 240);
      const val = invert ? 255 - base : base;
      png.data[idx] = val;
      png.data[idx + 1] = (val + 40) % 256;
      png.data[idx + 2] = (255 - val) % 256;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function paintRect(
  pngBuffer: Buffer,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  rgba: readonly [number, number, number, number],
): Buffer {
  const png = PNG.sync.read(pngBuffer);
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      if (x >= 0 && y >= 0 && x < png.width && y < png.height) {
        const idx = (y * png.width + x) * 4;
        png.data[idx] = rgba[0];
        png.data[idx + 1] = rgba[1];
        png.data[idx + 2] = rgba[2];
        png.data[idx + 3] = rgba[3];
      }
    }
  }
  return PNG.sync.write(png);
}

afterEach(() => {
  while (tempDirsToCleanup.length > 0) {
    const dir = tempDirsToCleanup.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Stage 1 Anti-Cheat Jail Modules', () => {
  describe('ZeroRepoJail', () => {
    it('creates an isolated clean room in temp space and refuses repo-interior paths', () => {
      const customBase = makeTempDir('blindfold-clean-base-');
      const sessionId = `sess-${crypto.randomBytes(4).toString('hex')}`;
      const session = ZeroRepoJail.createCleanRoom({
        sessionId,
        baseDir: customBase,
      });

      expect(session.sessionId).toBe(sessionId);
      expect(fs.existsSync(session.cleanRoomDir)).toBe(true);
      expect(fs.existsSync(session.framesDir)).toBe(true);

      // Refuses current source repository (process.cwd())
      expect(() =>
        ZeroRepoJail.createCleanRoom({
          sessionId: 'repo-interior-test',
          baseDir: path.join(process.cwd(), '.blindfold-cache'),
        }),
      ).toThrowError(BlindfoldError);

      try {
        ZeroRepoJail.createCleanRoom({
          sessionId: 'repo-interior-test',
          baseDir: path.join(process.cwd(), '.blindfold-cache'),
        });
      } catch (err) {
        expect(err).toBeInstanceOf(BlindfoldError);
        expect((err as BlindfoldError).code).toBe('ERR_REPO_JAIL_VIOLATION');
      }

      // Refuses simulated repo markers (.git, Cargo.toml, pyproject.toml, package.json)
      for (const marker of ['.git', 'package.json', 'Cargo.toml', 'pyproject.toml']) {
        const fakeRepo = makeTempDir('blindfold-fake-repo-');
        if (marker === '.git') {
          fs.mkdirSync(path.join(fakeRepo, '.git'));
        } else {
          fs.writeFileSync(path.join(fakeRepo, marker), 'marker', 'utf8');
        }
        expect(() =>
          ZeroRepoJail.createCleanRoom({
            sessionId: 'nested-session',
            baseDir: path.join(fakeRepo, 'sub', 'clean'),
          }),
        ).toThrowError(/ERR_REPO_JAIL_VIOLATION|Refusing/);
      }

      // Refuses explicit forbiddenRoots
      const forbiddenRoot = makeTempDir('blindfold-forbidden-');
      expect(() =>
        ZeroRepoJail.createCleanRoom({
          sessionId: 'forbidden-test',
          baseDir: path.join(forbiddenRoot, 'child'),
          forbiddenRoots: [forbiddenRoot],
        }),
      ).toThrowError(BlindfoldError);
    });

    it('recursively strips DOM/HTML/CSS/console/selector/xpath/aria/titles/sourcePath and HTML markup', () => {
      const dirty = {
        frameId: 'F0001',
        summary: 'Clicked <button class="cta">Submit</button> when x < 100',
        dom: '<div>secret</div>',
        html: '<html><body>hi</body></html>',
        css: '.cta { color: red; }',
        consoleLogs: ['warn: internal'],
        selector: '#submit-btn',
        xpath: '//button[@id="submit-btn"]',
        ariaLabel: 'Submit form',
        windowTitle: 'Admin Secret Title',
        internalTitle: 'Debug Pane',
        sourcePath: 'src/App.tsx',
        nested: {
          ok: true,
          note: 'Status: <span>Active</span><!-- comment --><script>alert(1)</script>',
          computedStyle: { display: 'flex' },
          cssSelector: '.foo > .bar',
          items: [
            { label: '<b>Item 1</b>', ariaRole: 'button' },
            { label: 'Item 2', stackTrace: 'at line 10' },
          ],
        },
      };

      const cleaned = ZeroRepoJail.sanitizeAgentResponse(dirty) as Record<
        string,
        unknown
      >;

      expect(cleaned.frameId).toBe('F0001');
      expect(cleaned.summary).toBe('Clicked Submit when x < 100');
      expect(cleaned.dom).toBeUndefined();
      expect(cleaned.html).toBeUndefined();
      expect(cleaned.css).toBeUndefined();
      expect(cleaned.consoleLogs).toBeUndefined();
      expect(cleaned.selector).toBeUndefined();
      expect(cleaned.xpath).toBeUndefined();
      expect(cleaned.ariaLabel).toBeUndefined();
      expect(cleaned.windowTitle).toBeUndefined();
      expect(cleaned.internalTitle).toBeUndefined();
      expect(cleaned.sourcePath).toBeUndefined();

      const nested = cleaned.nested as Record<string, unknown>;
      expect(nested.ok).toBe(true);
      expect(nested.note).toBe('Status: Active');
      expect(nested.computedStyle).toBeUndefined();
      expect(nested.cssSelector).toBeUndefined();
      expect(nested.items).toEqual([
        { label: 'Item 1' },
        { label: 'Item 2' },
      ]);
    });

    it('renders coordinate ruler PNG with exact margins and preserves every app pixel verbatim', () => {
      const appW = 240;
      const appH = 160;
      const rawPng = makeGradientPng(appW, appH);
      const result = ZeroRepoJail.renderCoordinateRulerPng(rawPng);

      expect(result.appWidth).toBe(appW);
      expect(result.appHeight).toBe(appH);
      expect(result.offsetX).toBe(28);
      expect(result.offsetY).toBe(28);
      expect(result.totalWidth).toBe(appW + 28 + 8);
      expect(result.totalHeight).toBe(appH + 28 + 8);

      const src = PNG.sync.read(rawPng);
      const out = PNG.sync.read(result.pngBuffer);
      expect(out.width).toBe(result.totalWidth);
      expect(out.height).toBe(result.totalHeight);

      // Verify every pixel of the app viewport is preserved bit-for-bit
      for (let y = 0; y < appH; y++) {
        for (let x = 0; x < appW; x++) {
          const sIdx = (y * appW + x) * 4;
          const oIdx = ((result.offsetY + y) * out.width + (result.offsetX + x)) * 4;
          expect(out.data[oIdx]).toBe(src.data[sIdx]);
          expect(out.data[oIdx + 1]).toBe(src.data[sIdx + 1]);
          expect(out.data[oIdx + 2]).toBe(src.data[sIdx + 2]);
          expect(out.data[oIdx + 3]).toBe(src.data[sIdx + 3]);
        }
      }

      // Verify major tick mark at x=100 (offsetX + 100 = 128) in top margin
      const tickIdx = (24 * out.width + (result.offsetX + 100)) * 4;
      expect(out.data[tickIdx]).toBe(215);
      expect(out.data[tickIdx + 1]).toBe(224);
      expect(out.data[tickIdx + 2]).toBe(238);
    });
  });

  describe('FrameTokenAuthority', () => {
    it('enforces single-use burn, rejects replay, forged signatures, stale tokens, and persists across instances', () => {
      const dir = makeTempDir('blindfold-token-');
      const tokenPath = path.join(dir, 'token-state.json');

      const auth1 = new FrameTokenAuthority('sess-token-1', tokenPath);
      const t1 = auth1.issueToken('look');
      expect(t1.frameId).toBe('F0001');
      expect(t1.token.startsWith('bf1.')).toBe(true);

      // Missing token
      expect(() => auth1.consumeTokenForAction('')).toThrowError(BlindfoldError);
      try {
        auth1.consumeTokenForAction(undefined);
      } catch (err) {
        expect((err as BlindfoldError).code).toBe('ERR_FRAME_TOKEN_MISSING');
      }

      // Forged signature
      const parts = t1.token.split('.');
      const badSig = `${parts[0]}.${parts[1]}.${'a'.repeat(64)}`;
      try {
        auth1.consumeTokenForAction(badSig);
        expect.fail('Expected ERR_FRAME_TOKEN_INVALID');
      } catch (err) {
        expect(err).toBeInstanceOf(BlindfoldError);
        expect((err as BlindfoldError).code).toBe('ERR_FRAME_TOKEN_INVALID');
      }

      // Cross-instance consumption succeeds once
      const auth2 = new FrameTokenAuthority('sess-token-1', tokenPath);
      const receipt = auth2.consumeTokenForAction(t1.token);
      expect(receipt.frameId).toBe('F0001');
      expect(receipt.kind).toBe('look');

      // Replay fails on another instance with ERR_FRAME_TOKEN_BURNED
      const auth3 = new FrameTokenAuthority('sess-token-1', tokenPath);
      try {
        auth3.consumeTokenForAction(t1.token);
        expect.fail('Expected ERR_FRAME_TOKEN_BURNED');
      } catch (err) {
        expect(err).toBeInstanceOf(BlindfoldError);
        expect((err as BlindfoldError).code).toBe('ERR_FRAME_TOKEN_BURNED');
      }

      // Issuing a newer token supersedes any unburned older token
      const t2 = auth3.issueToken('squint');
      const t3 = auth3.issueToken('focus');
      expect(t2.frameId).toBe('F0002');
      expect(t3.frameId).toBe('F0003');

      try {
        auth3.consumeTokenForAction(t2.token);
        expect.fail('Expected stale token t2 to be ERR_FRAME_TOKEN_BURNED');
      } catch (err) {
        expect((err as BlindfoldError).code).toBe('ERR_FRAME_TOKEN_BURNED');
      }

      const receipt3 = auth3.consumeTokenForAction(t3.token);
      expect(receipt3.frameId).toBe('F0003');
    });
  });

  describe('CommitmentLedger', () => {
    it('rejects incomplete commitments, requires pre-action sealing before outcome, and catches 1-byte tampering', () => {
      const dir = makeTempDir('blindfold-ledger-');
      const ledgerPath = path.join(dir, 'session-ledger.jsonl');
      const ledger = new CommitmentLedger('sess-ledger-1', ledgerPath);

      // Incomplete fields fail with ERR_COMMITMENT_INCOMPLETE
      try {
        ledger.appendPreActionCommitment({
          thought: 'short',
          targetDesc: 'ok',
          expectation: 'bad',
          findDifficulty: 6,
        });
        expect.fail('Expected ERR_COMMITMENT_INCOMPLETE');
      } catch (err) {
        expect(err).toBeInstanceOf(BlindfoldError);
        expect((err as BlindfoldError).code).toBe('ERR_COMMITMENT_INCOMPLETE');
      }

      // Cannot append outcome before a sealed pre-action commitment
      try {
        ledger.appendActionOutcome({
          commitmentId: 'C0001',
          success: true,
        });
        expect.fail('Expected ERR_COMMITMENT_INCOMPLETE');
      } catch (err) {
        expect((err as BlindfoldError).code).toBe('ERR_COMMITMENT_INCOMPLETE');
      }

      // Valid pre-action commitment -> outcome
      const c1 = ledger.appendPreActionCommitment({
        thought: 'Inspecting primary submit button at bottom right of form',
        targetDesc: 'Blue Submit button',
        expectation: 'Confirmation banner appears below header',
        findDifficulty: 2,
        actionType: 'click',
        coordinates: { x: 180, y: 120 },
        frameId: 'F0001',
      });
      expect(c1.prevHash).toBe(GENESIS_PREV_HASH);
      expect(c1.seq).toBe(1);

      const o1 = ledger.appendActionOutcome({
        commitmentId: 'C0001',
        success: true,
        afterFrameId: 'F0002',
        deadClickDetected: false,
        uxTrapLoopDetected: false,
      });
      expect(o1.prevHash).toBe(c1.entryHash);
      expect(o1.seq).toBe(2);

      const okCheck = CommitmentLedger.verifyLedgerIntegrity(ledgerPath);
      expect(okCheck.valid).toBe(true);
      expect(okCheck.entryCount).toBe(2);
      expect(okCheck.headHash).toBe(o1.entryHash);

      // Tamper 1 byte in the first entry
      const originalRaw = fs.readFileSync(ledgerPath, 'utf8');
      const tamperedRaw = originalRaw.replace('Blue Submit button', 'Blue Submit buttom');
      expect(tamperedRaw).not.toBe(originalRaw);
      fs.writeFileSync(ledgerPath, tamperedRaw, 'utf8');

      const tamperCheck = CommitmentLedger.verifyLedgerIntegrity(ledgerPath);
      expect(tamperCheck.valid).toBe(false);
      expect(tamperCheck.failedSeq).toBe(1);

      // Truncation detection
      fs.writeFileSync(ledgerPath, originalRaw.slice(0, -5), 'utf8');
      const truncCheck = CommitmentLedger.verifyLedgerIntegrity(ledgerPath);
      expect(truncCheck.valid).toBe(false);
    });
  });

  describe('PixelDiffAndLoopDetector', () => {
    it('computes RMSE, 16x16 grid localization, 64-bit dHash, and DEAD_CLICK_DETECTED accurately', () => {
      const w = 160;
      const h = 160;
      const base = makeSolidPng(w, h, [30, 30, 30, 255]);

      // Identical frame -> dead click
      const deadReport = compareFrames(base, base);
      expect(deadReport.rmse).toBe(0);
      expect(deadReport.changedPixelPercent).toBe(0);
      expect(deadReport.dHashDistance).toBe(0);
      expect(deadReport.deadClickDetected).toBe(true);
      expect(deadReport.flags).toEqual(['DEAD_CLICK_DETECTED']);

      // Subpixel noise (delta = 4 <= 6) -> still rejected as noise -> dead click
      const noisy = paintRect(base, 0, 0, w, h, [34, 34, 34, 255]);
      const noiseReport = compareFrames(base, noisy);
      expect(noiseReport.changedPixels).toBe(0);
      expect(noiseReport.changedPixelPercent).toBe(0);
      expect(noiseReport.deadClickDetected).toBe(true);

      // Real button state change in bottom-right corner [120..159, 120..159]
      const changed = paintRect(base, 120, 120, 40, 40, [240, 200, 40, 255]);
      const realReport = compareFrames(base, changed);
      expect(realReport.deadClickDetected).toBe(false);
      expect(realReport.flags).toEqual([]);
      expect(realReport.changedPixels).toBe(1600);
      expect(realReport.changedPixelPercent).toBeCloseTo((1600 / (w * h)) * 100, 4);
      expect(realReport.rmse).toBeGreaterThan(0);
      expect(realReport.normalizedRmse).toBeGreaterThan(0);

      // 16x16 spatial localization: top-left (0,0) untouched, bottom-right (15,15) 100% changed
      expect(realReport.grid16x16[0]?.[0]).toBe(0);
      expect(realReport.grid16x16[15]?.[15]).toBe(100);

      // dHash format & distance on visually distinct gradients
      const gradA = makeGradientPng(128, 128, false);
      const gradB = makeGradientPng(128, 128, true);
      const hA = computeDHash64(gradA);
      const hB = computeDHash64(gradB);
      expect(hA).toMatch(/^[0-9a-f]{16}$/);
      expect(hB).toMatch(/^[0-9a-f]{16}$/);
      expect(hammingDistance64(hA, hA)).toBe(0);
      expect(hammingDistance64(hA, hB)).toBeGreaterThan(10);
    });

    it('detects UX_TRAP_LOOP_DETECTED for 48px spatial cluster and 4-state dHash oscillation, with disk persistence', () => {
      const dir = makeTempDir('blindfold-loop-');
      const loopPath = path.join(dir, 'loop-state.json');

      // (a) Spatial cluster <= 48px with < 0.5% change
      const spatialDetector = new LoopDetector();
      const r1 = spatialDetector.recordClick({
        x: 200,
        y: 300,
        changedPixelPercent: 0.01,
        afterDHash: '0123456789abcdef',
      });
      expect(r1.uxTrapLoopDetected).toBe(false);

      const r2 = spatialDetector.recordClick({
        x: 225,
        y: 310,
        changedPixelPercent: 0.1,
        afterDHash: '0123456789abcde0',
      });
      expect(r2.uxTrapLoopDetected).toBe(false);

      spatialDetector.save(loopPath);
      const reloaded = LoopDetector.load(loopPath);
      const r3 = reloaded.recordClick({
        x: 210,
        y: 325,
        changedPixelPercent: 0.0,
        afterDHash: 'fedcba9876543210',
      });
      expect(r3.uxTrapLoopDetected).toBe(true);
      expect(r3.reason).toBe('spatial_cluster');
      expect(r3.flags).toEqual(['UX_TRAP_LOOP_DETECTED']);

      // Negative spatial test: clicks > 48px apart do not trigger spatial cluster
      const spreadDetector = new LoopDetector();
      expect(
        spreadDetector.recordClick({
          x: 50,
          y: 50,
          changedPixelPercent: 0.0,
          afterDHash: '1111111111111111',
        }).uxTrapLoopDetected,
      ).toBe(false);
      expect(
        spreadDetector.recordClick({
          x: 150,
          y: 50,
          changedPixelPercent: 0.0,
          afterDHash: '2222222222222222',
        }).uxTrapLoopDetected,
      ).toBe(false);
      expect(
        spreadDetector.recordClick({
          x: 250,
          y: 50,
          changedPixelPercent: 0.0,
          afterDHash: '3333333333333333',
        }).uxTrapLoopDetected,
      ).toBe(false);

      // (b) 4-state dHash oscillation (A -> B -> A' -> B' within hammingDistance <= 3)
      const oscDetector = new LoopDetector();
      const hashA1 = '0000000000000000';
      const hashB1 = 'ffffffffffffffff';
      const hashA2 = '0000000000000003'; // distance 2 from hashA1
      const hashB2 = 'fffffffffffffffc'; // distance 2 from hashB1

      expect(oscDetector.recordPostActionHash(hashA1).uxTrapLoopDetected).toBe(false);
      expect(oscDetector.recordPostActionHash(hashB1).uxTrapLoopDetected).toBe(false);
      expect(oscDetector.recordPostActionHash(hashA2).uxTrapLoopDetected).toBe(false);
      const oscRes = oscDetector.recordPostActionHash(hashB2);
      expect(oscRes.uxTrapLoopDetected).toBe(true);
      expect(oscRes.reason).toBe('state_oscillation');
      expect(oscRes.flags).toEqual(['UX_TRAP_LOOP_DETECTED']);

      // Negative test: escaping from A -> A -> A -> B is progress, not oscillation
      const escapeDetector = new LoopDetector();
      escapeDetector.recordPostActionHash(hashA1);
      escapeDetector.recordPostActionHash(hashA1);
      escapeDetector.recordPostActionHash(hashA1);
      const escRes = escapeDetector.recordPostActionHash(hashB1);
      expect(escRes.uxTrapLoopDetected).toBe(false);
    });
  });
});
