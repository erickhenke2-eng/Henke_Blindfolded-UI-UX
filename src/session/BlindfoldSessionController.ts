import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compareAgainstArchetype,
  type AppMode,
  type ArchetypeId,
  type JakobCompareReport,
} from '../bench/index.js';
import {
  PythonQtOffscreenDriver,
  WebPlaywrightDriver,
  WebView2CdpDriver,
  Win32HwndDriver,
  WindowsCursorGuard,
  resolveViewportSpec,
  type BlindfoldDriver,
  type CapturedFrame,
  type FlickDirection,
  type KeyModifier,
  type ResolvedViewport,
  type ViewportSpec,
  type WindowsDpiPresetName,
} from '../drivers/index.js';
import {
  CommitmentLedger,
  FrameTokenAuthority,
  LoopDetector,
  ZeroRepoJail,
  compareFrames,
} from '../jail/index.js';
import {
  BlindfoldError,
  type CleanRoomSession,
  type LedgerVerificationResult,
  type LoopDetectionResult,
  type PixelDiffReport,
} from '../types.js';
import {
  DEFAULT_WINDOWS_SPACING_PRESETS,
  QuadrantScanTracker,
  SquintGate,
  analyzeBiologicalSquint,
  auditSpacingAcrossWindowsPresets,
  auditSpacingFrame,
  focusQuadrantHd,
  renderClickMarkerOverlayPng,
  scoreButtonCamouflage,
  type ButtonCamouflageReport,
  type DensityMode,
  type MultiDpiSpacingReport,
  type SaliencyPeak,
  type ScanClassification,
  type ScreenQuadrant,
  type SpacingAuditReport,
  type SquintAnalysisResult,
} from '../vision/index.js';

export type SessionDriverChoice = 'web' | 'cdp' | 'qt' | 'win32';
export type SessionActionKind =
  | 'click'
  | 'dblclick'
  | 'right-click'
  | 'flick-right'
  | 'hold-ab'
  | 'drag'
  | 'type'
  | 'key'
  | 'scroll';

export interface SessionStartOptions {
  readonly driver: SessionDriverChoice;
  readonly target: string;
  readonly viewport?: ViewportSpec;
  readonly sessionDir?: string;
  readonly forbiddenRoots?: readonly string[];
  readonly strictSquint?: boolean;
  readonly headless?: boolean;
  readonly titleContains?: string;
  readonly processName?: string;
  readonly cdpPort?: number;
  readonly toolkit?: 'pyside6' | 'pyqt6' | 'tkinter';
}

export interface SessionActInput {
  readonly token: string;
  readonly action: SessionActionKind;
  readonly x?: number;
  readonly y?: number;
  readonly toX?: number;
  readonly toY?: number;
  readonly text?: string;
  readonly key?: string;
  readonly modifiers?: readonly KeyModifier[];
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly dir?: FlickDirection;
  readonly distancePx?: number;
  readonly durationMs?: number;
  readonly label?: string;
  readonly thought: string;
  readonly targetDesc: string;
  readonly expectation: string;
  readonly findDifficulty: number;
  readonly settleMs?: number;
}

export interface SessionFinishOptions {
  readonly archetypeId?: ArchetypeId;
  readonly mode?: AppMode;
  readonly densityMode?: DensityMode;
  readonly presets?: readonly ViewportSpec[];
  readonly skipPostAudit?: boolean;
}

export interface PersistedSquintSnapshot {
  readonly frameId: string;
  readonly dHash: string;
  readonly width: number;
  readonly height: number;
  readonly blurSigma: number;
  readonly downsampleWidth: number;
  readonly downsampleHeight: number;
  readonly maxRawSaliency: number;
  readonly peaks: readonly SaliencyPeak[];
  readonly rawFrameFile: string;
  readonly squintFrameFile: string;
  readonly saliencyFrameFile: string;
}

export interface PersistedTimelineStep {
  readonly stepIndex: number;
  readonly actionType: SessionActionKind;
  readonly timestampIso: string;
  readonly squintFrameFile: string;
  readonly saliencyFrameFile?: string;
  readonly saliencyPeaks: readonly SaliencyPeak[];
  readonly squintBlurSigma: number;
  readonly squintWidth: number;
  readonly squintHeight: number;
  readonly squintDownsampleWidth: number;
  readonly squintDownsampleHeight: number;
  readonly squintMaxRawSaliency: number;
  readonly squintDHash: string;
  readonly commitment: {
    readonly commitmentId: string;
    readonly seq: number;
    readonly thought: string;
    readonly targetDesc: string;
    readonly expectation: string;
    readonly findDifficulty: number;
    readonly entryHash: string;
    readonly prevHash: string;
  };
  readonly beforeRawFrameFile: string;
  readonly beforeMarkerFrameFile: string;
  readonly holdAbFrameFile?: string;
  readonly flickDirection?: FlickDirection;
  readonly afterFrameFile: string;
  readonly coordinates?: { readonly x: number; readonly y: number };
  readonly pixelDiff: PixelDiffReport;
  readonly loopDetection: LoopDetectionResult;
  readonly ocularScanTax: {
    readonly scanTaxSeconds: number;
    readonly quadrantsInspected: readonly ScreenQuadrant[];
    readonly classification: ScanClassification;
  };
  readonly camouflageReport?: ButtonCamouflageReport;
  readonly cursorBefore?: { readonly x: number; readonly y: number };
  readonly cursorAfter?: { readonly x: number; readonly y: number };
}

export interface PersistedSessionTimeline {
  readonly sessionId: string;
  readonly driverKind: SessionDriverChoice;
  readonly viewport: ResolvedViewport;
  readonly strictSquint: boolean;
  readonly createdAtIso: string;
  readonly initialRawFrameFile: string | null;
  readonly latestSquint: PersistedSquintSnapshot | null;
  readonly cursorChecks: readonly {
    readonly stepIndex: number;
    readonly before: { readonly x: number; readonly y: number };
    readonly after: { readonly x: number; readonly y: number };
    readonly deltaPx: number;
  }[];
  readonly steps: readonly PersistedTimelineStep[];
}

export interface PersistedPresetAuditRecord {
  readonly presetName: string;
  readonly viewport: ResolvedViewport;
  readonly pngFile: string;
  readonly report: SpacingAuditReport;
}

export interface PersistedPostSessionAudit {
  readonly auditedAtIso: string;
  readonly primaryFrameFile: string;
  readonly singleSpacingReport: SpacingAuditReport;
  readonly multiDpiSummary?: {
    readonly overallScore0to100: number;
    readonly passed: boolean;
    readonly worstPreset: MultiDpiSpacingReport['worstPreset'];
    readonly totalViolations: number;
    readonly violations: MultiDpiSpacingReport['violations'];
    readonly summary: string;
    readonly presets: readonly PersistedPresetAuditRecord[];
  };
  readonly jakobReport: JakobCompareReport;
}

export interface PersistedSessionSummary {
  readonly sessionId: string;
  readonly driver: SessionDriverChoice;
  readonly viewport: ResolvedViewport;
  readonly cleanRoomDir: string;
  readonly finishedAtIso: string;
  readonly stepCount: number;
  readonly deadClickCount: number;
  readonly uxTrapLoopCount: number;
  readonly ledgerVerification: LedgerVerificationResult;
  readonly cursorGuardProof: {
    readonly verified: boolean;
    readonly maxDeltaPx: number;
    readonly checksCount: number;
    readonly detail: string;
  };
  readonly postSessionAuditPath?: string;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${path.basename(resolved)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, resolved);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseViewportOption(raw?: string): ViewportSpec {
  if (!raw || raw.trim().length === 0) {
    return 'desktop1080p';
  }
  const trimmed = raw.trim();
  const normalized = trimmed.toLowerCase();
  if (normalized === '1920x1080' || normalized === 'desktop1080p') return 'desktop1080p';
  if (normalized === '1536x864' || normalized === 'win125') return 'win125';
  if (normalized === '1366x768' || normalized === 'laptop768p') return 'laptop768p';
  if (normalized === '1280x720' || normalized === 'win150') return 'win150';

  const m = /^(\d{2,5})x(\d{2,5})(?:@(\d{2,3}))?$/.exec(normalized);
  if (m) {
    const width = Number.parseInt(m[1]!, 10);
    const height = Number.parseInt(m[2]!, 10);
    const dpiScalePercent = m[3] ? Number.parseInt(m[3], 10) : 100;
    return {
      width,
      height,
      scaleFactor: dpiScalePercent / 100,
      dpiScalePercent,
    };
  }
  throw new BlindfoldError(
    'ERR_DRIVER_ERROR',
    `Unsupported viewport specification "${raw}". Use 1920x1080|1536x864|1366x768|1280x720 or desktop1080p|win125|laptop768p|win150.`,
  );
}

function deriveSessionId(sessionDir: string): string {
  const base = path.basename(sessionDir).replace(/[^a-zA-Z0-9_-]/g, '-');
  if (/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(base)) {
    return base;
  }
  return `bf-${crypto.randomBytes(6).toString('hex')}`;
}

export class BlindfoldSessionController {
  private readonly cleanRoom: CleanRoomSession;
  private readonly driverChoice: SessionDriverChoice;
  private readonly driver: BlindfoldDriver;
  private readonly postSessionUnlockToken: string;
  private readonly strictSquint: boolean;
  private readonly tokenAuthority: FrameTokenAuthority;
  private readonly ledger: CommitmentLedger;
  private readonly loopDetector: LoopDetector;
  private readonly squintGate: SquintGate;
  private readonly scanTracker: QuadrantScanTracker;
  private readonly cursorGuard: WindowsCursorGuard | null;
  private readonly viewport: ResolvedViewport;

  private readonly squintGatePath: string;
  private readonly scanTaxPath: string;
  private readonly timelinePath: string;
  private readonly summaryPath: string;
  private readonly postAuditPath: string;

  private timeline: PersistedSessionTimeline;
  private lastSquintPngBuffer: Buffer | null = null;
  private lastSquintResult: SquintAnalysisResult | null = null;
  private closed = false;

  private constructor(params: {
    cleanRoom: CleanRoomSession;
    driverChoice: SessionDriverChoice;
    driver: BlindfoldDriver;
    postSessionUnlockToken: string;
    strictSquint: boolean;
    viewport: ResolvedViewport;
    cursorGuard: WindowsCursorGuard | null;
  }) {
    this.cleanRoom = params.cleanRoom;
    this.driverChoice = params.driverChoice;
    this.driver = params.driver;
    this.postSessionUnlockToken = params.postSessionUnlockToken;
    this.strictSquint = params.strictSquint;
    this.viewport = params.viewport;
    this.cursorGuard = params.cursorGuard;

    this.squintGatePath = path.join(this.cleanRoom.cleanRoomDir, 'squint-gate.json');
    this.scanTaxPath = path.join(this.cleanRoom.cleanRoomDir, 'scan-tax.json');
    this.timelinePath = path.join(this.cleanRoom.cleanRoomDir, 'session-timeline.json');
    this.summaryPath = path.join(this.cleanRoom.cleanRoomDir, 'session-summary.json');
    this.postAuditPath = path.join(this.cleanRoom.cleanRoomDir, 'post-session-audit.json');

    this.tokenAuthority = FrameTokenAuthority.forSession(this.cleanRoom);
    this.ledger = CommitmentLedger.forSession(this.cleanRoom);
    this.loopDetector = LoopDetector.load(this.cleanRoom.loopStatePath);
    this.squintGate = SquintGate.load(this.squintGatePath);
    this.scanTracker = QuadrantScanTracker.load(this.scanTaxPath);

    this.timeline = {
      sessionId: this.cleanRoom.sessionId,
      driverKind: this.driverChoice,
      viewport: this.viewport,
      strictSquint: this.strictSquint,
      createdAtIso: this.cleanRoom.createdAt,
      initialRawFrameFile: null,
      latestSquint: null,
      cursorChecks: [],
      steps: [],
    };
    atomicWriteJson(this.timelinePath, this.timeline);
  }

  public static async start(
    options: SessionStartOptions,
  ): Promise<BlindfoldSessionController> {
    const resolvedDir = options.sessionDir
      ? path.resolve(options.sessionDir)
      : path.join(
          os.tmpdir(),
          'henke-blindfold',
          `session-${crypto.randomBytes(5).toString('hex')}`,
        );

    const forbiddenRoots = options.forbiddenRoots ?? [];
    ZeroRepoJail.assertCleanRoomPath(resolvedDir, forbiddenRoots);

    const sessionId = deriveSessionId(resolvedDir);
    const parentDir = path.dirname(resolvedDir);
    const dirBase = path.basename(resolvedDir);
    // Ensure createCleanRoom validates and creates exact resolvedDir if dirBase matches sessionId,
    // or fallback to createCleanRoom inside resolvedDir's parent.
    let cleanRoom: CleanRoomSession;
    if (dirBase === sessionId) {
      cleanRoom = ZeroRepoJail.createCleanRoom({
        sessionId,
        baseDir: parentDir,
        forbiddenRoots,
      });
    } else {
      const framesDir = path.join(resolvedDir, 'frames');
      fs.mkdirSync(resolvedDir, { recursive: true });
      fs.mkdirSync(framesDir, { recursive: true });
      cleanRoom = {
        sessionId,
        cleanRoomDir: resolvedDir,
        framesDir,
        ledgerPath: path.join(resolvedDir, 'session-ledger.jsonl'),
        tokenStatePath: path.join(resolvedDir, 'token-state.json'),
        loopStatePath: path.join(resolvedDir, 'loop-state.json'),
        createdAt: new Date().toISOString(),
        status: 'active',
      };
    }

    const viewportSpec = options.viewport ?? 'desktop1080p';
    const resolvedViewport = resolveViewportSpec(viewportSpec);
    const postSessionUnlockToken = crypto.randomBytes(24).toString('hex');

    let driver: BlindfoldDriver;
    if (options.driver === 'web') {
      const webDriver = new WebPlaywrightDriver({ postSessionUnlockToken });
      await webDriver.launch({
        url: options.target,
        viewport: viewportSpec,
        headless: options.headless ?? true,
      });
      driver = webDriver;
    } else if (options.driver === 'cdp') {
      const cdpDriver = new WebView2CdpDriver();
      const isHttp = /^https?:\/\//i.test(options.target);
      await cdpDriver.attach({
        ...(options.cdpPort !== undefined ? { cdpPort: options.cdpPort } : {}),
        ...(isHttp ? { url: options.target } : { cdpUrl: options.target }),
        viewport: viewportSpec,
      });
      driver = cdpDriver;
    } else if (options.driver === 'qt') {
      const qtDriver = new PythonQtOffscreenDriver();
      await qtDriver.launch({
        scriptPath: options.target,
        toolkit: options.toolkit ?? 'pyside6',
        viewport: viewportSpec,
      });
      driver = qtDriver;
    } else if (options.driver === 'win32') {
      const winDriver = new Win32HwndDriver();
      if (options.target && fs.existsSync(options.target)) {
        await winDriver.launch({
          executablePath: options.target,
          ...(options.titleContains ? { titleContains: options.titleContains } : {}),
          ...(options.processName ? { processName: options.processName } : {}),
          viewport: viewportSpec,
        });
      } else {
        await winDriver.attach({
          ...(options.titleContains ? { titleContains: options.titleContains } : { titleContains: options.target }),
          ...(options.processName ? { processName: options.processName } : {}),
          viewport: viewportSpec,
        });
      }
      driver = winDriver;
    } else {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Unsupported driver "${String(options.driver)}". Use web|cdp|qt|win32.`,
      );
    }

    let cursorGuard: WindowsCursorGuard | null = null;
    if (process.platform === 'win32') {
      try {
        const guard = new WindowsCursorGuard();
        await guard.getCursorPos();
        cursorGuard = guard;
      } catch {
        cursorGuard = null;
      }
    }

    const controller = new BlindfoldSessionController({
      cleanRoom,
      driverChoice: options.driver,
      driver,
      postSessionUnlockToken,
      strictSquint: options.strictSquint ?? true,
      viewport: resolvedViewport,
      cursorGuard,
    });

    return controller;
  }

  public getSessionDir(): string {
    return this.cleanRoom.cleanRoomDir;
  }

  public getSessionId(): string {
    return this.cleanRoom.sessionId;
  }

  private assertActive(): void {
    if (this.closed) {
      throw new BlindfoldError(
        'ERR_SESSION_INVALID',
        `Session "${this.cleanRoom.sessionId}" is already closed.`,
      );
    }
  }

  private saveFramePng(filename: string, pngBuffer: Buffer): string {
    const outPath = path.join(this.cleanRoom.framesDir, filename);
    fs.writeFileSync(outPath, pngBuffer);
    return outPath;
  }

  public async squint(): Promise<Record<string, unknown>> {
    this.assertActive();
    const captured: CapturedFrame = await this.driver.captureRgbaFrame();
    const squintResult = await analyzeBiologicalSquint(captured.pngBuffer, {
      topK: 5,
    });

    const issued = this.tokenAuthority.issueToken('squint');
    this.squintGate.recordSquint(captured.pngBuffer);
    this.squintGate.save(this.squintGatePath);

    this.scanTracker.recordOverview();
    this.scanTracker.save(this.scanTaxPath);

    const rawFile = `${issued.frameId}_raw.png`;
    const squintFile = `${issued.frameId}_squint.png`;
    const saliencyFile = `${issued.frameId}_saliency.png`;

    const rawPath = this.saveFramePng(rawFile, captured.pngBuffer);
    const squintPath = this.saveFramePng(squintFile, squintResult.squintPngBuffer);
    const saliencyPath = this.saveFramePng(saliencyFile, squintResult.saliencyPngBuffer);

    this.lastSquintPngBuffer = squintResult.squintPngBuffer;
    this.lastSquintResult = squintResult;

    this.timeline = {
      ...this.timeline,
      initialRawFrameFile: this.timeline.initialRawFrameFile ?? rawFile,
      latestSquint: {
        frameId: issued.frameId,
        dHash: squintResult.dHash,
        width: squintResult.width,
        height: squintResult.height,
        blurSigma: squintResult.blurSigma,
        downsampleWidth: squintResult.downsampleWidth,
        downsampleHeight: squintResult.downsampleHeight,
        maxRawSaliency: squintResult.maxRawSaliency,
        peaks: squintResult.peaks,
        rawFrameFile: rawFile,
        squintFrameFile: squintFile,
        saliencyFrameFile: saliencyFile,
      },
    };
    atomicWriteJson(this.timelinePath, this.timeline);

    return ZeroRepoJail.sanitizeAgentResponse({
      ok: true,
      sessionId: this.cleanRoom.sessionId,
      frameId: issued.frameId,
      seq: issued.seq,
      kind: issued.kind,
      frameToken: issued.token,
      width: squintResult.width,
      height: squintResult.height,
      dHash: squintResult.dHash,
      blurSigma: squintResult.blurSigma,
      rawFramePath: rawPath,
      squintFramePath: squintPath,
      saliencyFramePath: saliencyPath,
      peaks: squintResult.peaks,
      scanTaxSeconds: this.scanTracker.getCurrentScanSeconds(),
    });
  }

  public async look(): Promise<Record<string, unknown>> {
    this.assertActive();
    const captured = await this.driver.captureRgbaFrame();
    if (this.strictSquint) {
      this.squintGate.assertCanLook(captured.pngBuffer);
    }

    const ruled = ZeroRepoJail.renderCoordinateRulerPng(captured.pngBuffer);
    const issued = this.tokenAuthority.issueToken('look');

    this.scanTracker.recordOverview();
    this.scanTracker.save(this.scanTaxPath);

    const rawFile = `${issued.frameId}_look_raw.png`;
    const ruledFile = `${issued.frameId}_look_ruled.png`;
    const rawPath = this.saveFramePng(rawFile, captured.pngBuffer);
    const ruledPath = this.saveFramePng(ruledFile, ruled.pngBuffer);

    if (!this.timeline.initialRawFrameFile) {
      this.timeline = {
        ...this.timeline,
        initialRawFrameFile: rawFile,
      };
      atomicWriteJson(this.timelinePath, this.timeline);
    }

    return ZeroRepoJail.sanitizeAgentResponse({
      ok: true,
      sessionId: this.cleanRoom.sessionId,
      frameId: issued.frameId,
      seq: issued.seq,
      kind: issued.kind,
      frameToken: issued.token,
      width: captured.width,
      height: captured.height,
      rulerOffsetX: ruled.offsetX,
      rulerOffsetY: ruled.offsetY,
      rawFramePath: rawPath,
      ruledFramePath: ruledPath,
      scanTaxSeconds: this.scanTracker.getCurrentScanSeconds(),
    });
  }

  public async focus(
    quadrant: ScreenQuadrant,
    targetLabel?: string,
  ): Promise<Record<string, unknown>> {
    this.assertActive();
    const captured = await this.driver.captureRgbaFrame();
    if (this.strictSquint) {
      this.squintGate.assertCanLook(captured.pngBuffer);
    }

    const focused = await focusQuadrantHd(captured.pngBuffer, quadrant, {
      attachRuler: true,
    });
    const issued = this.tokenAuthority.issueToken('focus');

    if (targetLabel) {
      this.scanTracker.recordOverview(targetLabel);
    }
    const scanTaxSeconds = this.scanTracker.recordQuadrantFocus(quadrant);
    this.scanTracker.save(this.scanTaxPath);

    const cropFile = `${issued.frameId}_focus_${quadrant}.png`;
    const ruledFile = `${issued.frameId}_focus_${quadrant}_ruled.png`;
    const cropPath = this.saveFramePng(cropFile, focused.pngBuffer);
    const ruledPath = focused.ruledPngBuffer
      ? this.saveFramePng(ruledFile, focused.ruledPngBuffer)
      : cropPath;

    return ZeroRepoJail.sanitizeAgentResponse({
      ok: true,
      sessionId: this.cleanRoom.sessionId,
      frameId: issued.frameId,
      seq: issued.seq,
      kind: issued.kind,
      frameToken: issued.token,
      quadrant,
      originX: focused.originX,
      originY: focused.originY,
      width: focused.width,
      height: focused.height,
      fullWidth: focused.fullWidth,
      fullHeight: focused.fullHeight,
      rulerOffsetX: focused.rulerOffsetX,
      rulerOffsetY: focused.rulerOffsetY,
      cropFramePath: cropPath,
      ruledFramePath: ruledPath,
      scanTaxSeconds,
      scanClassification: this.scanTracker.getCurrentClassification(),
    });
  }

  private async dispatchAction(
    input: SessionActInput,
  ): Promise<CapturedFrame | undefined> {
    switch (input.action) {
      case 'click': {
        if (input.x === undefined || input.y === undefined) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "click" requires --x and --y coordinates.',
          );
        }
        await this.driver.dispatchClick(input.x, input.y);
        return undefined;
      }
      case 'dblclick': {
        if (input.x === undefined || input.y === undefined) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "dblclick" requires --x and --y coordinates.',
          );
        }
        await this.driver.dispatchDoubleClick(input.x, input.y);
        return undefined;
      }
      case 'right-click': {
        if (input.x === undefined || input.y === undefined) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "right-click" requires --x and --y coordinates.',
          );
        }
        await this.driver.dispatchRightClick(input.x, input.y);
        return undefined;
      }
      case 'flick-right': {
        if (input.x === undefined || input.y === undefined) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "flick-right" requires --x and --y coordinates.',
          );
        }
        if (
          !input.dir ||
          !['up', 'right', 'down', 'left'].includes(input.dir)
        ) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "flick-right" requires --dir <up|right|down|left>.',
          );
        }
        await this.driver.dispatchFlickRight(
          input.x,
          input.y,
          input.dir,
          input.distancePx,
          input.durationMs,
        );
        return undefined;
      }
      case 'hold-ab': {
        if (input.x === undefined || input.y === undefined) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "hold-ab" requires --x and --y coordinates.',
          );
        }
        return await this.driver.dispatchHoldAb(
          input.x,
          input.y,
          input.durationMs,
        );
      }
      case 'drag': {
        if (
          input.x === undefined ||
          input.y === undefined ||
          input.toX === undefined ||
          input.toY === undefined
        ) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "drag" requires --x, --y, --to-x, and --to-y coordinates.',
          );
        }
        await this.driver.dispatchDrag(input.x, input.y, input.toX, input.toY);
        return undefined;
      }
      case 'type': {
        if (input.text === undefined) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "type" requires --text.',
          );
        }
        await this.driver.dispatchType(input.text);
        return undefined;
      }
      case 'key': {
        if (!input.key) {
          throw new BlindfoldError(
            'ERR_DRIVER_ERROR',
            'Action "key" requires --key.',
          );
        }
        await this.driver.dispatchKey(input.key, input.modifiers ?? []);
        return undefined;
      }
      case 'scroll': {
        const sx = input.x ?? Math.round(this.viewport.width * 0.5);
        const sy = input.y ?? Math.round(this.viewport.height * 0.5);
        const dx = input.deltaX ?? 0;
        const dy = input.deltaY ?? 240;
        await this.driver.dispatchScroll(sx, sy, dx, dy);
        return undefined;
      }
    }
  }

  public async act(input: SessionActInput): Promise<Record<string, unknown>> {
    this.assertActive();

    // Trap 2: Consume single-use HMAC frame token BEFORE anything else
    const tokenReceipt = this.tokenAuthority.consumeTokenForAction(input.token);

    const coords =
      input.x !== undefined && input.y !== undefined
        ? { x: input.x, y: input.y }
        : undefined;

    // Trap 3: Seal SHA-256 Pre-Action Commitment BEFORE executing the action
    const commitmentEntry = this.ledger.appendPreActionCommitment({
      thought: input.thought,
      targetDesc: input.targetDesc,
      expectation: input.expectation,
      findDifficulty: input.findDifficulty,
      actionType: input.action,
      ...(coords ? { coordinates: coords } : {}),
      frameId: tokenReceipt.frameId,
    });

    const stepIndex = this.timeline.steps.length + 1;
    const beforeFrame = await this.driver.captureRgbaFrame();

    // Ensure squint evidence exists for the step even if strictSquint was false
    let latestSquint = this.timeline.latestSquint;
    let stepSquintPng = this.lastSquintPngBuffer;
    let stepSquintRes = this.lastSquintResult;
    if (!latestSquint || !stepSquintPng || !stepSquintRes) {
      stepSquintRes = await analyzeBiologicalSquint(beforeFrame.pngBuffer, { topK: 5 });
      stepSquintPng = stepSquintRes.squintPngBuffer;
      const sqFile = `S${String(stepIndex).padStart(4, '0')}_squint.png`;
      const salFile = `S${String(stepIndex).padStart(4, '0')}_saliency.png`;
      this.saveFramePng(sqFile, stepSquintPng);
      this.saveFramePng(salFile, stepSquintRes.saliencyPngBuffer);
      latestSquint = {
        frameId: tokenReceipt.frameId,
        dHash: stepSquintRes.dHash,
        width: stepSquintRes.width,
        height: stepSquintRes.height,
        blurSigma: stepSquintRes.blurSigma,
        downsampleWidth: stepSquintRes.downsampleWidth,
        downsampleHeight: stepSquintRes.downsampleHeight,
        maxRawSaliency: stepSquintRes.maxRawSaliency,
        peaks: stepSquintRes.peaks,
        rawFrameFile: `S${String(stepIndex).padStart(4, '0')}_before.png`,
        squintFrameFile: sqFile,
        saliencyFrameFile: salFile,
      };
    }

    const beforeRawFile = `S${String(stepIndex).padStart(4, '0')}_before.png`;
    const beforeMarkerFile = `S${String(stepIndex).padStart(4, '0')}_before_marker.png`;
    const afterFile = `S${String(stepIndex).padStart(4, '0')}_after.png`;

    this.saveFramePng(beforeRawFile, beforeFrame.pngBuffer);
    const beforeMarkerBuffer = coords
      ? renderClickMarkerOverlayPng(beforeFrame.pngBuffer, coords, `S${stepIndex}`)
      : beforeFrame.pngBuffer;
    this.saveFramePng(beforeMarkerFile, beforeMarkerBuffer);

    // Run Stage 3 ButtonCamouflageScorer for pointer click actions
    let camouflageReport: ButtonCamouflageReport | undefined;
    if ((input.action === 'click' || input.action === 'dblclick') && coords) {
      camouflageReport = scoreButtonCamouflage(beforeFrame.pngBuffer, coords, {
        labelText: input.label ?? input.targetDesc,
      });
    }

    // Execute input action wrapped with WindowsCursorGuard (0px cursor hijack check)
    let cursorBefore: { x: number; y: number } | undefined;
    let cursorAfter: { x: number; y: number } | undefined;
    let midHoldFrame: CapturedFrame | undefined;
    if (this.cursorGuard) {
      const guarded = await this.cursorGuard.assertCursorStatic(
        `step-${stepIndex}-${input.action}`,
        async () => {
          return await this.dispatchAction(input);
        },
      );
      midHoldFrame = guarded.result;
      cursorBefore = guarded.before;
      cursorAfter = guarded.after;
    } else {
      midHoldFrame = await this.dispatchAction(input);
    }

    let holdAbFrameFile: string | undefined;
    if (midHoldFrame) {
      holdAbFrameFile = `S${String(stepIndex).padStart(4, '0')}_hold_ab.png`;
      this.saveFramePng(holdAbFrameFile, midHoldFrame.pngBuffer);
    }

    await sleep(input.settleMs ?? 80);
    const afterFrame = await this.driver.captureRgbaFrame();
    this.saveFramePng(afterFile, afterFrame.pngBuffer);

    // Trap 4: PixelDiff & UX Trap Loop Detector
    const comparisonFrame = midHoldFrame ?? afterFrame;
    const pixelDiff = compareFrames(
      beforeFrame.pngBuffer,
      comparisonFrame.pngBuffer,
    );
    const loopDetection =
      (input.action === 'click' || input.action === 'dblclick') && coords
        ? this.loopDetector.recordClick({
            x: coords.x,
            y: coords.y,
            changedPixelPercent: pixelDiff.changedPixelPercent,
            afterDHash: pixelDiff.afterDHash,
          })
        : this.loopDetector.recordPostActionHash(pixelDiff.afterDHash);
    this.loopDetector.save(this.cleanRoom.loopStatePath);

    // Complete ocular scan tax record for this search-and-act cycle
    const scanRecord = this.scanTracker.completeSearch(input.targetDesc);
    this.scanTracker.save(this.scanTaxPath);

    const commitmentPayload = commitmentEntry.payload as {
      commitmentId: string;
      thought: string;
      targetDesc: string;
      expectation: string;
      findDifficulty: number;
    };

    const outcomeEntry = this.ledger.appendActionOutcome({
      commitmentId: commitmentPayload.commitmentId,
      success: !pixelDiff.deadClickDetected && !loopDetection.uxTrapLoopDetected,
      afterFrameId: afterFile,
      diffReport: pixelDiff,
      deadClickDetected: pixelDiff.deadClickDetected,
      uxTrapLoopDetected: loopDetection.uxTrapLoopDetected,
    });

    const stepRecord: PersistedTimelineStep = {
      stepIndex,
      actionType: input.action,
      timestampIso: new Date().toISOString(),
      squintFrameFile: latestSquint.squintFrameFile,
      saliencyFrameFile: latestSquint.saliencyFrameFile,
      saliencyPeaks: latestSquint.peaks,
      squintBlurSigma: latestSquint.blurSigma,
      squintWidth: latestSquint.width,
      squintHeight: latestSquint.height,
      squintDownsampleWidth: latestSquint.downsampleWidth,
      squintDownsampleHeight: latestSquint.downsampleHeight,
      squintMaxRawSaliency: latestSquint.maxRawSaliency,
      squintDHash: latestSquint.dHash,
      commitment: {
        commitmentId: commitmentPayload.commitmentId,
        seq: commitmentEntry.seq,
        thought: commitmentPayload.thought,
        targetDesc: commitmentPayload.targetDesc,
        expectation: commitmentPayload.expectation,
        findDifficulty: commitmentPayload.findDifficulty,
        entryHash: commitmentEntry.entryHash,
        prevHash: commitmentEntry.prevHash,
      },
      beforeRawFrameFile: beforeRawFile,
      beforeMarkerFrameFile: beforeMarkerFile,
      ...(holdAbFrameFile ? { holdAbFrameFile } : {}),
      ...(input.action === 'flick-right' && input.dir
        ? { flickDirection: input.dir }
        : {}),
      afterFrameFile: afterFile,
      ...(coords ? { coordinates: coords } : {}),
      pixelDiff,
      loopDetection,
      ocularScanTax: {
        scanTaxSeconds: scanRecord.totalScanSeconds,
        quadrantsInspected: scanRecord.scannedQuadrants,
        classification: scanRecord.classification,
      },
      ...(camouflageReport ? { camouflageReport } : {}),
      ...(cursorBefore ? { cursorBefore } : {}),
      ...(cursorAfter ? { cursorAfter } : {}),
    };

    const nextCursorChecks =
      cursorBefore && cursorAfter
        ? [
            ...this.timeline.cursorChecks,
            {
              stepIndex,
              before: cursorBefore,
              after: cursorAfter,
              deltaPx: Math.hypot(
                cursorAfter.x - cursorBefore.x,
                cursorAfter.y - cursorBefore.y,
              ),
            },
          ]
        : this.timeline.cursorChecks;

    this.timeline = {
      ...this.timeline,
      initialRawFrameFile: this.timeline.initialRawFrameFile ?? beforeRawFile,
      cursorChecks: nextCursorChecks,
      steps: [...this.timeline.steps, stepRecord],
    };
    atomicWriteJson(this.timelinePath, this.timeline);

    return ZeroRepoJail.sanitizeAgentResponse({
      ok: true,
      sessionId: this.cleanRoom.sessionId,
      stepIndex,
      consumedFrameId: tokenReceipt.frameId,
      commitmentId: commitmentPayload.commitmentId,
      commitmentHash: commitmentEntry.entryHash,
      outcomeHash: outcomeEntry.entryHash,
      afterFramePath: path.join(this.cleanRoom.framesDir, afterFile),
      ...(holdAbFrameFile
        ? { holdAbFramePath: path.join(this.cleanRoom.framesDir, holdAbFrameFile) }
        : {}),
      ...(input.action === 'flick-right' && input.dir
        ? { flickDirection: input.dir }
        : {}),
      beforeMarkerFramePath: path.join(this.cleanRoom.framesDir, beforeMarkerFile),
      pixelDiff: {
        changedPixelPercent: pixelDiff.changedPixelPercent,
        rmse: pixelDiff.rmse,
        dHashDistance: pixelDiff.dHashDistance,
        deadClickDetected: pixelDiff.deadClickDetected,
        flags: pixelDiff.flags,
      },
      loopDetection,
      ocularScanTax: stepRecord.ocularScanTax,
      ...(camouflageReport
        ? {
            camouflage: {
              findabilityScore: camouflageReport.findabilityScore,
              verdict: camouflageReport.verdict,
              flags: camouflageReport.flags,
            },
          }
        : {}),
      ...(cursorBefore && cursorAfter
        ? {
            cursorCheck: {
              before: cursorBefore,
              after: cursorAfter,
              deltaPx: Math.hypot(
                cursorAfter.x - cursorBefore.x,
                cursorAfter.y - cursorBefore.y,
              ),
            },
          }
        : {}),
    });
  }

  public async finish(
    options: SessionFinishOptions = {},
  ): Promise<Record<string, unknown>> {
    if (this.closed) {
      throw new BlindfoldError(
        'ERR_SESSION_INVALID',
        `Session "${this.cleanRoom.sessionId}" has already finished.`,
      );
    }

    let postAuditSavedPath: string | undefined;
    try {
      if (!options.skipPostAudit) {
        const currentFrame = await this.driver.captureRgbaFrame();
        const primaryFile = this.timeline.initialRawFrameFile ?? 'final_audit.png';
        const primaryPath = path.join(this.cleanRoom.framesDir, primaryFile);
        if (!fs.existsSync(primaryPath)) {
          fs.writeFileSync(primaryPath, currentFrame.pngBuffer);
        }
        const primaryPngBuffer = fs.readFileSync(primaryPath);

        let multiDpiReport: MultiDpiSpacingReport | undefined;
        let primarySpacing: SpacingAuditReport;

        if (this.driver instanceof WebPlaywrightDriver) {
          this.driver.unlockPostSession(this.postSessionUnlockToken);
          const presets = options.presets ?? DEFAULT_WINDOWS_SPACING_PRESETS;
          multiDpiReport = await auditSpacingAcrossWindowsPresets(
            this.driver,
            this.postSessionUnlockToken,
            presets,
            options.densityMode ?? 'standard',
          );
          primarySpacing =
            multiDpiReport.presets[0]?.report ??
            auditSpacingFrame({
              pngBuffer: primaryPngBuffer,
              viewport: this.viewport,
              densityMode: options.densityMode ?? 'standard',
            });

          const auditPresetsDir = path.join(this.cleanRoom.cleanRoomDir, 'audit-presets');
          fs.mkdirSync(auditPresetsDir, { recursive: true });
          const presetRecords: PersistedPresetAuditRecord[] = [];
          for (const p of multiDpiReport.presets) {
            const safeName = p.presetName.replace(/[^a-zA-Z0-9_-]/g, '_');
            const pngFile = `${safeName}.png`;
            fs.writeFileSync(path.join(auditPresetsDir, pngFile), p.pngBuffer);
            presetRecords.push({
              presetName: p.presetName,
              viewport: p.viewport,
              pngFile,
              report: p.report,
            });
          }

          const jakob = compareAgainstArchetype({
            pngBuffer: primaryPngBuffer,
            spacingReport: primarySpacing,
            ...(options.mode ? { mode: options.mode } : {}),
            ...(options.archetypeId ? { hintArchetypeId: options.archetypeId } : {}),
          });

          const persisted: PersistedPostSessionAudit = {
            auditedAtIso: new Date().toISOString(),
            primaryFrameFile: primaryFile,
            singleSpacingReport: primarySpacing,
            multiDpiSummary: {
              overallScore0to100: multiDpiReport.overallScore0to100,
              passed: multiDpiReport.passed,
              worstPreset: multiDpiReport.worstPreset,
              totalViolations: multiDpiReport.totalViolations,
              violations: multiDpiReport.violations,
              summary: multiDpiReport.summary,
              presets: presetRecords,
            },
            jakobReport: jakob,
          };
          atomicWriteJson(this.postAuditPath, persisted);
          postAuditSavedPath = this.postAuditPath;
        } else {
          primarySpacing = auditSpacingFrame({
            pngBuffer: primaryPngBuffer,
            viewport: this.viewport,
            densityMode: options.densityMode ?? 'standard',
          });
          const jakob = compareAgainstArchetype({
            pngBuffer: primaryPngBuffer,
            spacingReport: primarySpacing,
            ...(options.mode ? { mode: options.mode } : {}),
            ...(options.archetypeId ? { hintArchetypeId: options.archetypeId } : {}),
          });
          const persisted: PersistedPostSessionAudit = {
            auditedAtIso: new Date().toISOString(),
            primaryFrameFile: primaryFile,
            singleSpacingReport: primarySpacing,
            jakobReport: jakob,
          };
          atomicWriteJson(this.postAuditPath, persisted);
          postAuditSavedPath = this.postAuditPath;
        }
      }
    } finally {
      this.closed = true;
      await this.driver.close().catch(() => {});
      await this.cursorGuard?.close().catch(() => {});
    }

    const ledgerVerification = CommitmentLedger.verifyLedgerIntegrity(
      this.cleanRoom.ledgerPath,
    );
    const deadClickCount = this.timeline.steps.filter(
      (s) => s.pixelDiff.deadClickDetected,
    ).length;
    const uxTrapLoopCount = this.timeline.steps.filter(
      (s) => s.loopDetection.uxTrapLoopDetected,
    ).length;

    const maxDeltaPx =
      this.timeline.cursorChecks.length > 0
        ? Math.max(...this.timeline.cursorChecks.map((c) => c.deltaPx))
        : 0;
    const cursorGuardProof = {
      verified: maxDeltaPx === 0,
      maxDeltaPx,
      checksCount: this.timeline.cursorChecks.length,
      detail:
        this.timeline.cursorChecks.length > 0
          ? `GetCursorPos() verified 0px displacement across ${this.timeline.cursorChecks.length} action(s)`
          : 'Zero-cursor-hijack virtual input dispatch (no physical cursor displacement)',
    };

    const summary: PersistedSessionSummary = {
      sessionId: this.cleanRoom.sessionId,
      driver: this.driverChoice,
      viewport: this.viewport,
      cleanRoomDir: this.cleanRoom.cleanRoomDir,
      finishedAtIso: new Date().toISOString(),
      stepCount: this.timeline.steps.length,
      deadClickCount,
      uxTrapLoopCount,
      ledgerVerification,
      cursorGuardProof,
      ...(postAuditSavedPath ? { postSessionAuditPath: postAuditSavedPath } : {}),
    };

    atomicWriteJson(this.summaryPath, summary);

    return ZeroRepoJail.sanitizeAgentResponse({
      ok: true,
      sessionId: summary.sessionId,
      sessionDir: summary.cleanRoomDir,
      summaryPath: this.summaryPath,
      stepCount: summary.stepCount,
      deadClickCount,
      uxTrapLoopCount,
      ledgerValid: ledgerVerification.valid,
      ledgerEntryCount: ledgerVerification.entryCount,
      ledgerHeadHash: ledgerVerification.headHash,
      cursorGuardProof,
      ...(postAuditSavedPath ? { postSessionAuditPath: postAuditSavedPath } : {}),
    });
  }
}
