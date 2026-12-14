import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { BlindfoldError } from '../types.js';

interface PackageMeta {
  readonly name?: string;
  readonly version?: string;
}

interface DoctorCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

function readPackageMeta(): PackageMeta {
  const pkgUrl = new URL('../../package.json', import.meta.url);
  const pkgPath = fileURLToPath(pkgUrl);
  const raw = fs.readFileSync(pkgPath, 'utf8');
  return JSON.parse(raw) as PackageMeta;
}

function printHelp(version: string): void {
  const lines = [
    `henke-blindfolded-ui-ux v${version}`,
    '',
    'Usage:',
    '  blindfold <command> [options]',
    '',
    'Commands:',
    '  doctor       Verify Node.js runtime, platform, writable temp dir, and image libs',
    '  --help       Show this help message',
    '  --version    Show CLI version',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function checkNodeVersion(): DoctorCheck {
  const raw = process.versions.node;
  const major = Number.parseInt(raw.split('.')[0] ?? '0', 10);
  const ok = Number.isFinite(major) && major >= 20;
  return {
    name: 'node_version',
    ok,
    detail: ok
      ? `Node.js v${raw} (>= 20 required)`
      : `Node.js v${raw} is below minimum >= 20`,
  };
}

function checkPlatform(): DoctorCheck {
  const plat = process.platform;
  const arch = process.arch;
  const isWinX64 = plat === 'win32' && arch === 'x64';
  return {
    name: 'platform',
    ok: true,
    detail: isWinX64
      ? 'win32 x64 (primary target)'
      : `${plat} ${arch} (non-win32-x64 host)`,
  };
}

function checkTempDirWritable(): DoctorCheck {
  const tmpBase = path.join(os.tmpdir(), 'henke-blindfold');
  try {
    fs.mkdirSync(tmpBase, { recursive: true });
    const probeFile = path.join(
      tmpBase,
      `.doctor-probe-${process.pid}-${crypto.randomUUID()}.tmp`,
    );
    fs.writeFileSync(probeFile, 'ok\n', 'utf8');
    const content = fs.readFileSync(probeFile, 'utf8');
    fs.unlinkSync(probeFile);
    if (content !== 'ok\n') {
      return {
        name: 'temp_dir_writable',
        ok: false,
        detail: `Temp dir probe read mismatch at ${tmpBase}`,
      };
    }
    return {
      name: 'temp_dir_writable',
      ok: true,
      detail: `Writable clean-room root: ${tmpBase}`,
    };
  } catch (err) {
    return {
      name: 'temp_dir_writable',
      ok: false,
      detail: `Temp dir not writable (${tmpBase}): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function checkImageLibraries(): Promise<DoctorCheck> {
  try {
    const png = new PNG({ width: 2, height: 2 });
    png.data.fill(255);
    const buf = PNG.sync.write(png);
    const decoded = PNG.sync.read(buf);
    if (decoded.width !== 2 || decoded.height !== 2) {
      return {
        name: 'image_libs',
        ok: false,
        detail: 'pngjs round-trip returned unexpected dimensions',
      };
    }
    const sharpMod = await import('sharp');
    const sharpFn = sharpMod.default;
    const meta = await sharpFn(buf).metadata();
    if (meta.width !== 2 || meta.height !== 2) {
      return {
        name: 'image_libs',
        ok: false,
        detail: 'sharp metadata check returned unexpected dimensions',
      };
    }
    return {
      name: 'image_libs',
      ok: true,
      detail: 'pngjs and sharp native bindings operational',
    };
  } catch (err) {
    return {
      name: 'image_libs',
      ok: false,
      detail: `Image library check failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function runDoctor(jsonMode: boolean): Promise<number> {
  const checks: DoctorCheck[] = [
    checkNodeVersion(),
    checkPlatform(),
    checkTempDirWritable(),
    await checkImageLibraries(),
  ];

  const allOk = checks.every((c) => c.ok);
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ok: allOk, checks }, null, 2)}\n`);
  } else {
    for (const c of checks) {
      const tag = c.ok ? '[PASS]' : '[FAIL]';
      process.stdout.write(`${tag} ${c.name}: ${c.detail}\n`);
    }
  }
  return allOk ? 0 : 1;
}

export async function runCli(argv: string[]): Promise<number> {
  try {
    const meta = readPackageMeta();
    const version = meta.version ?? '0.0.0';
    const cmd = argv[0];

    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      printHelp(version);
      return 0;
    }

    if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
      process.stdout.write(`${version}\n`);
      return 0;
    }

    if (cmd === 'doctor') {
      const jsonMode = argv.includes('--json');
      return await runDoctor(jsonMode);
    }

    process.stderr.write(`Unknown command: ${cmd}\nRun --help for usage.\n`);
    return 1;
  } catch (err) {
    if (err instanceof BlindfoldError) {
      process.stderr.write(`[${err.code}] ${err.message}\n`);
      return 1;
    }
    process.stderr.write(
      `Unexpected CLI error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 1;
  }
}
