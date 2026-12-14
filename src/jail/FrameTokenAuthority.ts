import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BlindfoldError,
  type CaptureKind,
  type CleanRoomSession,
  type ConsumedTokenReceipt,
  type FrameTokenPayload,
  type IssuedFrameToken,
  type TokenAuthorityState,
  type TokenEntryState,
} from '../types.js';

const TOKEN_PREFIX = 'bf1';
const HMAC_KEY_BYTES = 32; // 256-bit HMAC-SHA256 key

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`,
  );
  const content = `${JSON.stringify(data, null, 2)}\n`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function isCaptureKind(value: unknown): value is CaptureKind {
  return value === 'look' || value === 'squint' || value === 'focus';
}

function formatFrameId(seq: number): string {
  return `F${String(seq).padStart(4, '0')}`;
}

export class FrameTokenAuthority {
  private readonly sessionId: string;
  private readonly statePath: string;

  constructor(sessionId: string, tokenStatePath: string) {
    this.sessionId = sessionId;
    this.statePath = path.resolve(tokenStatePath);
    this.ensureInitialized();
  }

  public static forSession(session: CleanRoomSession): FrameTokenAuthority {
    return new FrameTokenAuthority(session.sessionId, session.tokenStatePath);
  }

  private ensureInitialized(): void {
    if (fs.existsSync(this.statePath)) {
      const existing = this.loadState();
      if (existing.sessionId !== this.sessionId) {
        throw new BlindfoldError(
          'ERR_SESSION_INVALID',
          `Token state belongs to session "${existing.sessionId}", expected "${this.sessionId}".`,
        );
      }
      return;
    }

    const initialState: TokenAuthorityState = {
      sessionId: this.sessionId,
      hmacKeyHex: crypto.randomBytes(HMAC_KEY_BYTES).toString('hex'),
      nextSeq: 1,
      latestFrameId: null,
      latestSeq: 0,
      tokens: {},
    };
    atomicWriteJson(this.statePath, initialState);
  }

  private loadState(): TokenAuthorityState {
    let raw: string;
    try {
      raw = fs.readFileSync(this.statePath, 'utf8');
    } catch (err) {
      throw new BlindfoldError(
        'ERR_SESSION_INVALID',
        `Failed to read token state: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Token state file is corrupted (invalid JSON).',
      );
    }

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as TokenAuthorityState).sessionId !== 'string' ||
      typeof (parsed as TokenAuthorityState).hmacKeyHex !== 'string' ||
      typeof (parsed as TokenAuthorityState).nextSeq !== 'number'
    ) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Token state file failed schema validation.',
      );
    }

    return parsed as TokenAuthorityState;
  }

  private computeHmacHex(hmacKeyHex: string, payloadB64Url: string): string {
    const key = Buffer.from(hmacKeyHex, 'hex');
    return crypto
      .createHmac('sha256', key)
      .update(payloadB64Url, 'utf8')
      .digest('hex');
  }

  public issueToken(kind: CaptureKind): IssuedFrameToken {
    if (!isCaptureKind(kind)) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        `Unsupported capture kind: ${String(kind)}`,
      );
    }

    const state = this.loadState();
    const seq = state.nextSeq;
    const frameId = formatFrameId(seq);
    const issuedAt = new Date().toISOString();
    const nonce = crypto.randomBytes(12).toString('hex');

    // Supersede any previously unburned tokens so stale tokens cannot be reused.
    const updatedTokens: Record<string, TokenEntryState> = {};
    for (const [id, entry] of Object.entries(state.tokens)) {
      if (!entry.burned) {
        updatedTokens[id] = {
          ...entry,
          burned: true,
          burnedAt: issuedAt,
          burnReason: `superseded_by_${frameId}`,
        };
      } else {
        updatedTokens[id] = entry;
      }
    }

    updatedTokens[frameId] = {
      frameId,
      seq,
      kind,
      issuedAt,
      burned: false,
      burnedAt: null,
      burnReason: null,
    };

    const nextState: TokenAuthorityState = {
      sessionId: state.sessionId,
      hmacKeyHex: state.hmacKeyHex,
      nextSeq: seq + 1,
      latestFrameId: frameId,
      latestSeq: seq,
      tokens: updatedTokens,
    };

    const payload: FrameTokenPayload = {
      v: 1,
      sessionId: state.sessionId,
      frameId,
      seq,
      kind,
      issuedAt,
      nonce,
    };
    const payloadB64Url = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    const hmacHex = this.computeHmacHex(state.hmacKeyHex, payloadB64Url);
    const token = `${TOKEN_PREFIX}.${payloadB64Url}.${hmacHex}`;

    atomicWriteJson(this.statePath, nextState);

    return {
      token,
      frameId,
      seq,
      kind,
      issuedAt,
    };
  }

  public consumeTokenForAction(
    token: string | undefined | null,
  ): ConsumedTokenReceipt {
    if (typeof token !== 'string' || token.trim().length === 0) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_MISSING',
        'A fresh single-use frame token is required before executing any UI action.',
      );
    }

    const trimmed = token.trim();
    const parts = trimmed.split('.');
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Malformed frame token structure.',
      );
    }

    const payloadB64Url = parts[1];
    const providedHmacHex = parts[2];
    if (
      !payloadB64Url ||
      !providedHmacHex ||
      !/^[0-9a-f]{64}$/i.test(providedHmacHex)
    ) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Malformed frame token encoding or signature.',
      );
    }

    const state = this.loadState();
    const expectedHmacHex = this.computeHmacHex(
      state.hmacKeyHex,
      payloadB64Url,
    );

    const providedBuf = Buffer.from(providedHmacHex.toLowerCase(), 'hex');
    const expectedBuf = Buffer.from(expectedHmacHex, 'hex');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Frame token signature verification failed.',
      );
    }

    let payload: unknown;
    try {
      const jsonText = Buffer.from(payloadB64Url, 'base64url').toString('utf8');
      payload = JSON.parse(jsonText);
    } catch {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Frame token payload could not be decoded.',
      );
    }

    if (typeof payload !== 'object' || payload === null) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Frame token payload is not an object.',
      );
    }

    const typed = payload as Partial<FrameTokenPayload>;
    if (
      typed.v !== 1 ||
      typed.sessionId !== state.sessionId ||
      typeof typed.frameId !== 'string' ||
      typeof typed.seq !== 'number' ||
      !isCaptureKind(typed.kind) ||
      typeof typed.issuedAt !== 'string' ||
      typeof typed.nonce !== 'string'
    ) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        'Frame token payload failed validation or belongs to another session.',
      );
    }

    const entry = state.tokens[typed.frameId];
    if (!entry || entry.seq !== typed.seq || entry.kind !== typed.kind) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_INVALID',
        `Unknown or mismatched frame token "${typed.frameId}".`,
      );
    }

    if (entry.burned || entry.seq !== state.latestSeq) {
      throw new BlindfoldError(
        'ERR_FRAME_TOKEN_BURNED',
        `Frame token "${typed.frameId}" has already been burned or superseded (${entry.burnReason ?? 'stale'}). Capture a fresh frame first.`,
        { frameId: typed.frameId, seq: typed.seq, burnReason: entry.burnReason },
      );
    }

    const consumedAt = new Date().toISOString();
    const updatedTokens: Record<string, TokenEntryState> = {
      ...state.tokens,
      [typed.frameId]: {
        ...entry,
        burned: true,
        burnedAt: consumedAt,
        burnReason: 'consumed',
      },
    };

    const nextState: TokenAuthorityState = {
      ...state,
      tokens: updatedTokens,
    };

    // Persist burn BEFORE returning so replay or multi-action chaining cannot pass.
    atomicWriteJson(this.statePath, nextState);

    return {
      frameId: entry.frameId,
      seq: entry.seq,
      kind: entry.kind,
      issuedAt: entry.issuedAt,
      consumedAt,
    };
  }
}
