export type BlindfoldErrorCode =
  | 'ERR_REPO_JAIL_VIOLATION'
  | 'ERR_FRAME_TOKEN_MISSING'
  | 'ERR_FRAME_TOKEN_INVALID'
  | 'ERR_FRAME_TOKEN_BURNED'
  | 'ERR_COMMITMENT_INCOMPLETE'
  | 'ERR_LEDGER_INTEGRITY_VIOLATION'
  | 'ERR_CDP_FORBIDDEN_DOMAIN'
  | 'ERR_DRIVER_ERROR'
  | 'ERR_INVALID_IMAGE'
  | 'ERR_SESSION_INVALID'
  | 'ERR_SQUINT_REQUIRED_FIRST';

export class BlindfoldError extends Error {
  public readonly code: BlindfoldErrorCode;
  public readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    code: BlindfoldErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'BlindfoldError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor?: number;
}

export type CaptureKind = 'look' | 'squint' | 'focus';

export type SessionStatus = 'active' | 'closed';

export interface RgbaColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface CleanRoomOptions {
  readonly sessionId: string;
  readonly baseDir?: string;
  readonly forbiddenRoots?: readonly string[];
}

export interface CleanRoomSession {
  readonly sessionId: string;
  readonly cleanRoomDir: string;
  readonly framesDir: string;
  readonly ledgerPath: string;
  readonly tokenStatePath: string;
  readonly loopStatePath: string;
  readonly createdAt: string;
  readonly status: SessionStatus;
}

export interface CoordinateRulerOptions {
  readonly topMargin?: number;
  readonly leftMargin?: number;
  readonly rightMargin?: number;
  readonly bottomMargin?: number;
  readonly minorTickStep?: number;
  readonly majorTickStep?: number;
}

export interface CoordinateRulerResult {
  readonly pngBuffer: Buffer;
  readonly appWidth: number;
  readonly appHeight: number;
  readonly totalWidth: number;
  readonly totalHeight: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export interface FrameTokenPayload {
  readonly v: 1;
  readonly sessionId: string;
  readonly frameId: string;
  readonly seq: number;
  readonly kind: CaptureKind;
  readonly issuedAt: string;
  readonly nonce: string;
}

export interface IssuedFrameToken {
  readonly token: string;
  readonly frameId: string;
  readonly seq: number;
  readonly kind: CaptureKind;
  readonly issuedAt: string;
}

export interface ConsumedTokenReceipt {
  readonly frameId: string;
  readonly seq: number;
  readonly kind: CaptureKind;
  readonly issuedAt: string;
  readonly consumedAt: string;
}

export interface TokenEntryState {
  readonly frameId: string;
  readonly seq: number;
  readonly kind: CaptureKind;
  readonly issuedAt: string;
  readonly burned: boolean;
  readonly burnedAt: string | null;
  readonly burnReason: string | null;
}

export interface TokenAuthorityState {
  readonly sessionId: string;
  readonly hmacKeyHex: string;
  readonly nextSeq: number;
  readonly latestFrameId: string | null;
  readonly latestSeq: number;
  readonly tokens: Record<string, TokenEntryState>;
}

export interface PreActionCommitmentInput {
  readonly thought: string;
  readonly targetDesc: string;
  readonly expectation: string;
  readonly findDifficulty: number;
  readonly actionType?: string;
  readonly coordinates?: { readonly x: number; readonly y: number };
  readonly frameId?: string;
}

export interface PreActionCommitmentPayload {
  readonly commitmentId: string;
  readonly thought: string;
  readonly targetDesc: string;
  readonly expectation: string;
  readonly findDifficulty: 1 | 2 | 3 | 4 | 5;
  readonly actionType?: string;
  readonly coordinates?: { readonly x: number; readonly y: number };
  readonly frameId?: string;
}

export interface ActionOutcomeInput {
  readonly commitmentId: string;
  readonly success: boolean;
  readonly afterFrameId?: string;
  readonly diffReport?: PixelDiffReport;
  readonly deadClickDetected?: boolean;
  readonly uxTrapLoopDetected?: boolean;
  readonly notes?: string;
}

export interface ActionOutcomePayload {
  readonly commitmentId: string;
  readonly success: boolean;
  readonly afterFrameId?: string;
  readonly diffSummary?: {
    readonly changedPixelPercent: number;
    readonly rmse: number;
    readonly normalizedRmse: number;
    readonly dHashDistance: number;
    readonly deadClickDetected: boolean;
  };
  readonly deadClickDetected: boolean;
  readonly uxTrapLoopDetected: boolean;
  readonly notes?: string;
}

export type LedgerEntryType = 'pre_action_commitment' | 'action_outcome';

export interface LedgerEntry {
  readonly seq: number;
  readonly entryId: string;
  readonly type: LedgerEntryType;
  readonly timestamp: string;
  readonly sessionId: string;
  readonly prevHash: string;
  readonly entryHash: string;
  readonly payload: PreActionCommitmentPayload | ActionOutcomePayload;
}

export interface LedgerVerificationResult {
  readonly valid: boolean;
  readonly entryCount: number;
  readonly headHash: string;
  readonly error?: string;
  readonly failedSeq?: number;
}

export type DiffFlag = 'DEAD_CLICK_DETECTED';
export type LoopFlag = 'UX_TRAP_LOOP_DETECTED';

export interface PixelDiffReport {
  readonly width: number;
  readonly height: number;
  readonly totalPixels: number;
  readonly changedPixels: number;
  readonly changedPixelPercent: number;
  readonly rmse: number;
  readonly normalizedRmse: number;
  readonly grid16x16: readonly (readonly number[])[];
  readonly beforeDHash: string;
  readonly afterDHash: string;
  readonly dHashDistance: number;
  readonly deadClickDetected: boolean;
  readonly flags: readonly DiffFlag[];
}

export interface LoopClickEvent {
  readonly x: number;
  readonly y: number;
  readonly changedPixelPercent: number;
  readonly afterDHash: string;
  readonly timestamp?: string;
}

export interface LoopDetectorState {
  readonly clickEvents: readonly LoopClickEvent[];
  readonly postActionHashes: readonly string[];
}

export interface LoopDetectionResult {
  readonly uxTrapLoopDetected: boolean;
  readonly reason: 'spatial_cluster' | 'state_oscillation' | null;
  readonly flags: readonly LoopFlag[];
  readonly details?: string;
}
