import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BlindfoldError,
  type ActionOutcomeInput,
  type ActionOutcomePayload,
  type CleanRoomSession,
  type LedgerEntry,
  type LedgerVerificationResult,
  type PreActionCommitmentInput,
  type PreActionCommitmentPayload,
} from '../types.js';

export const GENESIS_PREV_HASH = '0'.repeat(64);

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const val = record[key];
    if (val !== undefined) {
      sorted[key] = canonicalize(val);
    }
  }
  return sorted;
}

function computeEntryHash(
  entryWithoutHash: Omit<LedgerEntry, 'entryHash'>,
): string {
  const canonicalJson = JSON.stringify(canonicalize(entryWithoutHash));
  return crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

function validatePreActionCommitment(
  input: PreActionCommitmentInput,
): Omit<PreActionCommitmentPayload, 'commitmentId'> {
  const violations: string[] = [];

  const thought =
    typeof input.thought === 'string' ? input.thought.trim() : '';
  if (thought.length < 10) {
    violations.push('thought must be at least 10 non-blank characters');
  }

  const targetDesc =
    typeof input.targetDesc === 'string' ? input.targetDesc.trim() : '';
  if (targetDesc.length < 4) {
    violations.push('targetDesc must be at least 4 non-blank characters');
  }

  const expectation =
    typeof input.expectation === 'string' ? input.expectation.trim() : '';
  if (expectation.length < 6) {
    violations.push('expectation must be at least 6 non-blank characters');
  }

  const diff = input.findDifficulty;
  if (
    typeof diff !== 'number' ||
    !Number.isInteger(diff) ||
    diff < 1 ||
    diff > 5
  ) {
    violations.push('findDifficulty must be an integer between 1 and 5');
  }

  if (violations.length > 0) {
    throw new BlindfoldError(
      'ERR_COMMITMENT_INCOMPLETE',
      `Pre-action commitment rejected: ${violations.join('; ')}`,
      { violations },
    );
  }

  const base: Omit<PreActionCommitmentPayload, 'commitmentId'> = {
    thought,
    targetDesc,
    expectation,
    findDifficulty: diff as 1 | 2 | 3 | 4 | 5,
    ...(input.actionType !== undefined ? { actionType: input.actionType } : {}),
    ...(input.coordinates !== undefined
      ? { coordinates: { x: input.coordinates.x, y: input.coordinates.y } }
      : {}),
    ...(input.frameId !== undefined ? { frameId: input.frameId } : {}),
  };

  return base;
}

export class CommitmentLedger {
  private readonly sessionId: string;
  private readonly ledgerPath: string;

  constructor(sessionId: string, ledgerPath: string) {
    this.sessionId = sessionId;
    this.ledgerPath = path.resolve(ledgerPath);
    fs.mkdirSync(path.dirname(this.ledgerPath), { recursive: true });
  }

  public static forSession(session: CleanRoomSession): CommitmentLedger {
    return new CommitmentLedger(session.sessionId, session.ledgerPath);
  }

  private readExistingEntries(): LedgerEntry[] {
    if (!fs.existsSync(this.ledgerPath)) {
      return [];
    }
    const raw = fs.readFileSync(this.ledgerPath, 'utf8');
    if (raw.length === 0) {
      return [];
    }
    const check = CommitmentLedger.verifyLedgerIntegrity(this.ledgerPath);
    if (!check.valid) {
      throw new BlindfoldError(
        'ERR_LEDGER_INTEGRITY_VIOLATION',
        `Refusing to append to tampered or invalid ledger: ${check.error ?? 'unknown error'}`,
        { failedSeq: check.failedSeq, ledgerPath: this.ledgerPath },
      );
    }

    const lines = raw.endsWith('\n')
      ? raw.slice(0, -1).split('\n')
      : raw.split('\n');
    return lines.map((line) => JSON.parse(line) as LedgerEntry);
  }

  private appendEntry(
    type: LedgerEntry['type'],
    entryId: string,
    payload: PreActionCommitmentPayload | ActionOutcomePayload,
    existing: readonly LedgerEntry[],
  ): LedgerEntry {
    const seq = existing.length + 1;
    const prevEntry = existing[existing.length - 1];
    const prevHash = prevEntry ? prevEntry.entryHash : GENESIS_PREV_HASH;
    const timestamp = new Date().toISOString();

    const withoutHash: Omit<LedgerEntry, 'entryHash'> = {
      seq,
      entryId,
      type,
      timestamp,
      sessionId: this.sessionId,
      prevHash,
      payload,
    };

    const entryHash = computeEntryHash(withoutHash);
    const fullEntry: LedgerEntry = {
      ...withoutHash,
      entryHash,
    };

    fs.appendFileSync(this.ledgerPath, `${JSON.stringify(fullEntry)}\n`, 'utf8');
    return fullEntry;
  }

  public appendPreActionCommitment(input: PreActionCommitmentInput): LedgerEntry {
    const validated = validatePreActionCommitment(input);
    const existing = this.readExistingEntries();
    const commitmentId = `C${String(existing.length + 1).padStart(4, '0')}`;
    const payload: PreActionCommitmentPayload = {
      commitmentId,
      ...validated,
    };
    return this.appendEntry(
      'pre_action_commitment',
      commitmentId,
      payload,
      existing,
    );
  }

  public appendActionOutcome(input: ActionOutcomeInput): LedgerEntry {
    if (
      typeof input.commitmentId !== 'string' ||
      input.commitmentId.trim().length === 0
    ) {
      throw new BlindfoldError(
        'ERR_COMMITMENT_INCOMPLETE',
        'Action outcome requires a valid commitmentId from a sealed pre_action_commitment.',
      );
    }

    const existing = this.readExistingEntries();
    const matchingCommitment = existing.find(
      (entry) =>
        entry.type === 'pre_action_commitment' &&
        (entry.payload as PreActionCommitmentPayload).commitmentId ===
          input.commitmentId,
    );

    if (!matchingCommitment) {
      throw new BlindfoldError(
        'ERR_COMMITMENT_INCOMPLETE',
        `Cannot append action_outcome without an existing pre_action_commitment for "${input.commitmentId}".`,
        { commitmentId: input.commitmentId },
      );
    }

    const alreadyHasOutcome = existing.some(
      (entry) =>
        entry.type === 'action_outcome' &&
        (entry.payload as ActionOutcomePayload).commitmentId ===
          input.commitmentId,
    );
    if (alreadyHasOutcome) {
      throw new BlindfoldError(
        'ERR_COMMITMENT_INCOMPLETE',
        `Commitment "${input.commitmentId}" already has a sealed action_outcome.`,
        { commitmentId: input.commitmentId },
      );
    }

    const payload: ActionOutcomePayload = {
      commitmentId: input.commitmentId,
      success: input.success,
      ...(input.afterFrameId !== undefined
        ? { afterFrameId: input.afterFrameId }
        : {}),
      ...(input.diffReport !== undefined
        ? {
            diffSummary: {
              changedPixelPercent: input.diffReport.changedPixelPercent,
              rmse: input.diffReport.rmse,
              normalizedRmse: input.diffReport.normalizedRmse,
              dHashDistance: input.diffReport.dHashDistance,
              deadClickDetected: input.diffReport.deadClickDetected,
            },
          }
        : {}),
      deadClickDetected:
        input.deadClickDetected ??
        input.diffReport?.deadClickDetected ??
        false,
      uxTrapLoopDetected: input.uxTrapLoopDetected ?? false,
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    };

    const outcomeId = `O${String(existing.length + 1).padStart(4, '0')}`;
    return this.appendEntry('action_outcome', outcomeId, payload, existing);
  }

  public static verifyLedgerIntegrity(
    ledgerPath: string,
  ): LedgerVerificationResult {
    const resolved = path.resolve(ledgerPath);
    if (!fs.existsSync(resolved)) {
      return {
        valid: false,
        entryCount: 0,
        headHash: GENESIS_PREV_HASH,
        error: `Ledger file does not exist: ${resolved}`,
      };
    }

    const raw = fs.readFileSync(resolved, 'utf8');
    if (raw.length === 0) {
      return {
        valid: true,
        entryCount: 0,
        headHash: GENESIS_PREV_HASH,
      };
    }

    if (!raw.endsWith('\n')) {
      return {
        valid: false,
        entryCount: 0,
        headHash: GENESIS_PREV_HASH,
        error: 'Ledger file is truncated (missing trailing newline).',
      };
    }

    const lines = raw.slice(0, -1).split('\n');
    let expectedPrevHash = GENESIS_PREV_HASH;
    let sessionId: string | null = null;
    const sealedCommitments = new Set<string>();
    const sealedOutcomes = new Set<string>();

    for (let i = 0; i < lines.length; i++) {
      const expectedSeq = i + 1;
      const line = lines[i] ?? '';
      if (line.trim().length === 0) {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `Blank or corrupted line at seq ${expectedSeq}.`,
        };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `Malformed JSON at seq ${expectedSeq}.`,
        };
      }

      if (typeof parsed !== 'object' || parsed === null) {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `Entry at seq ${expectedSeq} is not a JSON object.`,
        };
      }

      const entry = parsed as LedgerEntry;
      if (entry.seq !== expectedSeq) {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `Sequence mismatch at line ${expectedSeq}: got seq ${String(entry.seq)}.`,
        };
      }

      if (sessionId === null) {
        sessionId = entry.sessionId;
      } else if (entry.sessionId !== sessionId) {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `Session mismatch at seq ${expectedSeq}: expected "${sessionId}", got "${String(entry.sessionId)}".`,
        };
      }

      if (entry.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `prevHash linkage broken at seq ${expectedSeq}.`,
        };
      }

      if (entry.type === 'pre_action_commitment') {
        const commitmentPayload = entry.payload as PreActionCommitmentPayload;
        if (
          typeof commitmentPayload?.commitmentId !== 'string' ||
          commitmentPayload.commitmentId.length === 0
        ) {
          return {
            valid: false,
            entryCount: i,
            headHash: expectedPrevHash,
            failedSeq: expectedSeq,
            error: `Invalid pre_action_commitment payload at seq ${expectedSeq}.`,
          };
        }
        sealedCommitments.add(commitmentPayload.commitmentId);
      } else if (entry.type === 'action_outcome') {
        const outcomePayload = entry.payload as ActionOutcomePayload;
        if (
          typeof outcomePayload?.commitmentId !== 'string' ||
          !sealedCommitments.has(outcomePayload.commitmentId) ||
          sealedOutcomes.has(outcomePayload.commitmentId)
        ) {
          return {
            valid: false,
            entryCount: i,
            headHash: expectedPrevHash,
            failedSeq: expectedSeq,
            error: `action_outcome at seq ${expectedSeq} lacks a unique preceding pre_action_commitment.`,
          };
        }
        sealedOutcomes.add(outcomePayload.commitmentId);
      } else {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `Unknown ledger entry type at seq ${expectedSeq}.`,
        };
      }

      const { entryHash, ...withoutHash } = entry;
      const recomputed = computeEntryHash(withoutHash);
      if (entryHash !== recomputed) {
        return {
          valid: false,
          entryCount: i,
          headHash: expectedPrevHash,
          failedSeq: expectedSeq,
          error: `Hash mismatch at seq ${expectedSeq}: entry was modified.`,
        };
      }

      expectedPrevHash = entryHash;
    }

    return {
      valid: true,
      entryCount: lines.length,
      headHash: expectedPrevHash,
    };
  }
}
