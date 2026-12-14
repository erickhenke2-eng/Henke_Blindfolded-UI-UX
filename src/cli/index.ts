import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import {
  collectReferences,
  compareAgainstArchetype,
  getAllArchetypeIds,
  getArchetypeConsensus,
  listBlueprints,
  type AppMode,
  type ArchetypeId,
  type InspectorSide,
} from '../bench/index.js';
import {
  Win32BridgeClient,
  detectWindowsChromiumBrowser,
  findChromeExecutable,
  findEdgeExecutable,
  resolvePythonExecutable,
  type CursorPoint,
} from '../drivers/index.js';
import { BlindfoldError } from '../types.js';
import { auditSpacingFrame, type BoundingBox } from '../vision/index.js';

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
    '  doctor        Verify Node.js runtime, platform, writable temp dir, and image libs',
    '  bench list    List 100-app workbench & showcase blueprints (--summary, --mode, --archetype)',
    '  bench compare Compare a PNG screenshot against Jakob\'s Law archetype consensus',
    '  bench collect Capture live Playwright reference shots into .blindfold-cache/references',
    '  --help        Show this help message',
    '  --version     Show CLI version',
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

function checkPythonRuntime(): DoctorCheck {
  try {
    const py = resolvePythonExecutable();
    return {
      name: 'python_runtime',
      ok: true,
      detail: `${py.version} (${py.command})`,
    };
  } catch (err) {
    return {
      name: 'python_runtime',
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function checkChromiumBrowsers(): DoctorCheck {
  const chromeExe = findChromeExecutable();
  const edgeExe = findEdgeExecutable();
  try {
    const selected = detectWindowsChromiumBrowser();
    const available: string[] = [];
    if (selected.kind === 'playwright-chromium') {
      available.push(`playwright-chromium=${selected.executablePath ?? 'installed'}`);
    }
    if (chromeExe) {
      available.push(`chrome=${chromeExe}`);
    }
    if (edgeExe) {
      available.push(`msedge=${edgeExe}`);
    }
    return {
      name: 'chromium_browsers',
      ok: true,
      detail: `Selected=${selected.kind}; available=[${available.join(', ')}]`,
    };
  } catch (err) {
    return {
      name: 'chromium_browsers',
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkWin32Bridge(): Promise<DoctorCheck> {
  if (process.platform !== 'win32') {
    return {
      name: 'win32_dpi_cursor_bridge',
      ok: true,
      detail: `Skipped on non-Windows host (${process.platform})`,
    };
  }
  try {
    const ping = await Win32BridgeClient.singleShot<{ pong: boolean; dpiMode: string }>(
      'ping',
      {},
    );
    const cursor = await Win32BridgeClient.singleShot<CursorPoint>(
      'get_cursor_pos',
      {},
    );
    return {
      name: 'win32_dpi_cursor_bridge',
      ok: ping.pong,
      detail: `Ready (dpiMode=${ping.dpiMode}, cursor=${cursor.x},${cursor.y})`,
    };
  } catch (err) {
    return {
      name: 'win32_dpi_cursor_bridge',
      ok: false,
      detail: `Win32 bridge failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function runDoctor(jsonMode: boolean): Promise<number> {
  const checks: DoctorCheck[] = [
    checkNodeVersion(),
    checkPlatform(),
    checkTempDirWritable(),
    await checkImageLibraries(),
    checkPythonRuntime(),
    checkChromiumBrowsers(),
    await checkWin32Bridge(),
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

function readFlagValue(args: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === flag && i + 1 < args.length) {
      return args[i + 1];
    }
    if (token && token.startsWith(`${flag}=`)) {
      return token.slice(flag.length + 1);
    }
  }
  return undefined;
}

function parseBoxFlag(raw: string | undefined): BoundingBox | undefined {
  if (!raw) return undefined;
  const parts = raw.split(',').map((n) => Number.parseFloat(n.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Invalid --cta-box "${raw}". Expected x,y,width,height numbers.`,
    );
  }
  return {
    x: parts[0]!,
    y: parts[1]!,
    width: parts[2]!,
    height: parts[3]!,
  };
}

function runBenchList(args: readonly string[]): number {
  const jsonMode = args.includes('--json');
  const summaryMode = args.includes('--summary');
  const modeRaw = readFlagValue(args, '--mode');
  const mode =
    modeRaw === 'workbench' || modeRaw === 'showcase'
      ? (modeRaw as AppMode)
      : undefined;
  const archRaw = readFlagValue(args, '--archetype') as ArchetypeId | undefined;
  const query = readFlagValue(args, '--query');

  const items = listBlueprints({
    ...(mode ? { mode } : {}),
    ...(archRaw ? { archetypeId: archRaw } : {}),
    ...(query ? { query } : {}),
  });

  if (summaryMode) {
    const archetypeIds = getAllArchetypeIds(mode);
    const byArchetype = archetypeIds.map((id) => {
      const consensus = getArchetypeConsensus(id);
      return {
        archetypeId: id,
        archetypeName: consensus.archetypeName,
        mode: consensus.mode,
        count: consensus.appCount,
        dominantCtaQuadrant: `${consensus.dominantCtaQuadrant} (${consensus.dominantCtaQuadrantPct}%)`,
        dominantInspectorSide: `${consensus.dominantInspectorSide} (${consensus.dominantInspectorSidePct}%)`,
        medianChromePct: Math.round(consensus.medianChromeBudgetRatio * 100),
      };
    });
    const workbenchTotal = items.filter((b) => b.mode === 'workbench').length;
    const showcaseTotal = items.filter((b) => b.mode === 'showcase').length;
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ total: items.length, workbenchTotal, showcaseTotal, archetypes: byArchetype }, null, 2)}\n`,
      );
    } else {
      process.stdout.write(
        `Atlas Bench Catalog: total=${items.length} (workbench=${workbenchTotal}, showcase=${showcaseTotal})\n`,
      );
      for (const a of byArchetype) {
        process.stdout.write(
          `  - ${a.archetypeId} [${a.mode}]: ${a.count} apps | CTA=${a.dominantCtaQuadrant} | Insp=${a.dominantInspectorSide} | Chrome=${a.medianChromePct}%\n`,
        );
      }
    }
    return 0;
  }

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ count: items.length, blueprints: items }, null, 2)}\n`);
  } else {
    process.stdout.write(`Found ${items.length} blueprint(s):\n`);
    for (const bp of items) {
      process.stdout.write(
        `  - ${bp.id} | ${bp.name} (${bp.vendor}) | ${bp.mode}/${bp.archetypeId} | chrome=${Math.round(bp.chromeBudgetRatio * 100)}% | CTA=${bp.primaryCta.quadrant}\n`,
      );
    }
  }
  return 0;
}

function runBenchCompare(args: readonly string[]): number {
  const jsonMode = args.includes('--json');
  const imagePath = readFlagValue(args, '--image');
  if (!imagePath) {
    process.stderr.write('Missing required --image <png-path> for `blindfold bench compare`.\n');
    return 1;
  }
  const resolvedImage = path.resolve(imagePath);
  if (!fs.existsSync(resolvedImage)) {
    process.stderr.write(`Image file not found: ${resolvedImage}\n`);
    return 1;
  }

  const pngBuffer = fs.readFileSync(resolvedImage);
  const modeRaw = readFlagValue(args, '--mode');
  const mode =
    modeRaw === 'workbench' || modeRaw === 'showcase'
      ? (modeRaw as AppMode)
      : undefined;
  const hintArchetypeId = readFlagValue(args, '--archetype') as ArchetypeId | undefined;
  const kwRaw = readFlagValue(args, '--keywords');
  const keywords = kwRaw
    ? kwRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const declaredCtaBox = parseBoxFlag(readFlagValue(args, '--cta-box'));
  const inspRaw = readFlagValue(args, '--inspector');
  const declaredInspectorSide =
    inspRaw === 'left' || inspRaw === 'right' || inspRaw === 'bottom' || inspRaw === 'none'
      ? (inspRaw as InspectorSide)
      : undefined;
  const dpiRaw = readFlagValue(args, '--dpi');
  const windowsDpiScalePercent = dpiRaw ? Number.parseInt(dpiRaw, 10) : undefined;
  const hasQuickSearch = args.includes('--no-quick-search') ? false : undefined;

  const spacingReport = auditSpacingFrame({ pngBuffer });
  const report = compareAgainstArchetype({
    pngBuffer,
    spacingReport,
    ...(mode ? { mode } : {}),
    ...(hintArchetypeId ? { hintArchetypeId } : {}),
    ...(keywords ? { keywords } : {}),
    ...(declaredCtaBox ? { declaredCtaBox } : {}),
    ...(declaredInspectorSide ? { declaredInspectorSide } : {}),
    ...(windowsDpiScalePercent && Number.isFinite(windowsDpiScalePercent)
      ? { windowsDpiScalePercent }
      : {}),
    ...(hasQuickSearch !== undefined ? { hasQuickSearch } : {}),
  });

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${report.summary}\n`);
    process.stdout.write(
      `Matched Archetype: ${report.consensus.archetypeName} (score=${report.matchedArchetype.similarityScore}/100)\n`,
    );
    process.stdout.write(
      `Champions: ${report.topChampions.map((c) => c.name).join(', ')}\n`,
    );
    process.stdout.write(`Champion SVG: ${report.championWireframeSvgPath}\n`);
    for (const finding of report.brokenExpectations) {
      process.stdout.write(`  [${finding.severity.toUpperCase()}] ${finding.code}: ${finding.message}\n`);
    }
    for (const rec of report.recommendations) {
      process.stdout.write(`  -> ${rec}\n`);
    }
  }
  return report.passed ? 0 : 1;
}

async function runBenchCollect(args: readonly string[]): Promise<number> {
  const jsonMode = args.includes('--json');
  const sampleRaw = readFlagValue(args, '--sample');
  const limitRaw = readFlagValue(args, '--limit');
  const shotsRaw = readFlagValue(args, '--shots');
  const outDir = readFlagValue(args, '--out');
  const modeRaw = readFlagValue(args, '--mode');
  const archRaw = readFlagValue(args, '--archetype') as ArchetypeId | undefined;

  const sample = sampleRaw ? Number.parseInt(sampleRaw, 10) : undefined;
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
  const shotsPerSite = shotsRaw ? Number.parseInt(shotsRaw, 10) : undefined;
  const mode =
    modeRaw === 'workbench' || modeRaw === 'showcase'
      ? (modeRaw as AppMode)
      : undefined;

  const manifest = await collectReferences({
    ...(sample && Number.isFinite(sample) ? { sample } : {}),
    ...(limit && Number.isFinite(limit) ? { limit } : {}),
    ...(shotsPerSite && Number.isFinite(shotsPerSite) ? { shotsPerSite } : {}),
    ...(outDir ? { outputDir: outDir } : {}),
    ...(mode ? { mode } : {}),
    ...(archRaw ? { archetypeId: archRaw } : {}),
  });

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Collected ${manifest.targetsSucceeded}/${manifest.targetsAttempted} targets (${manifest.totalShots} PNG shots) via ${manifest.browserKind} into ${manifest.outputDir}\n`,
    );
    for (const t of manifest.targets) {
      process.stdout.write(
        `  - ${t.id} [${t.status}${t.usedFallbackUrl ? ':fallback' : ''}]: ${t.shots.length} shot(s) -> ${t.finalUrl}\n`,
      );
    }
  }
  return manifest.targetsSucceeded > 0 ? 0 : 1;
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

    if (cmd === 'bench') {
      const sub = argv[1];
      const rest = argv.slice(2);
      if (sub === 'list') {
        return runBenchList(rest);
      }
      if (sub === 'compare') {
        return runBenchCompare(rest);
      }
      if (sub === 'collect') {
        return await runBenchCollect(rest);
      }
      process.stderr.write(
        `Unknown bench subcommand: ${sub ?? '(none)'}. Use list | compare | collect.\n`,
      );
      return 1;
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
