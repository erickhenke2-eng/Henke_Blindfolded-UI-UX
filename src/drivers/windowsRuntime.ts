import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { BlindfoldError } from '../types.js';

export interface DetectedBrowser {
  readonly kind: 'explicit' | 'playwright-chromium' | 'chrome' | 'msedge';
  readonly executablePath?: string;
  readonly channel?: 'chrome' | 'msedge';
}

export interface DetectedPython {
  readonly command: string;
  readonly version: string;
}

const WINDOWS_CHROME_SUBPATHS = [
  ['Google', 'Chrome', 'Application', 'chrome.exe'],
] as const;

const WINDOWS_EDGE_SUBPATHS = [
  ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
] as const;

function collectWindowsBrowserCandidates(
  subpaths: readonly (readonly string[])[],
): string[] {
  const roots = [
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
    process.env.LOCALAPPDATA,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  const candidates: string[] = [];
  for (const root of roots) {
    for (const parts of subpaths) {
      candidates.push(path.join(root, ...parts));
    }
  }
  return candidates;
}

function queryWindowsAppPathRegistry(exeName: string): string | undefined {
  if (process.platform !== 'win32') {
    return undefined;
  }
  const keys = [
    `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
    `HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
  ];
  for (const key of keys) {
    try {
      const stdout = execFileSync('reg.exe', ['query', key, '/ve'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
      });
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const match = /REG_(?:SZ|EXPAND_SZ)\s+(.+)$/.exec(line);
        if (match?.[1]) {
          const candidate = match[1].trim().replace(/^"(.*)"$/, '$1');
          if (candidate.length > 0 && fs.existsSync(candidate)) {
            return candidate;
          }
        }
      }
    } catch {
      // Key missing or inaccessible; try next location.
    }
  }
  return undefined;
}

export function findChromeExecutable(): string | undefined {
  for (const candidate of collectWindowsBrowserCandidates(WINDOWS_CHROME_SUBPATHS)) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return queryWindowsAppPathRegistry('chrome.exe');
}

export function findEdgeExecutable(): string | undefined {
  for (const candidate of collectWindowsBrowserCandidates(WINDOWS_EDGE_SUBPATHS)) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return queryWindowsAppPathRegistry('msedge.exe');
}

export function detectWindowsChromiumBrowser(
  explicitExecutablePath?: string,
  preferredChannel?: 'chrome' | 'msedge' | 'chromium',
): DetectedBrowser {
  if (explicitExecutablePath && explicitExecutablePath.trim().length > 0) {
    const resolved = path.resolve(explicitExecutablePath);
    if (!fs.existsSync(resolved)) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Explicit browser executable does not exist: ${resolved}`,
      );
    }
    return { kind: 'explicit', executablePath: resolved };
  }

  if (preferredChannel === 'chrome') {
    const chromeExe = findChromeExecutable();
    return {
      kind: 'chrome',
      channel: 'chrome',
      ...(chromeExe ? { executablePath: chromeExe } : {}),
    };
  }

  if (preferredChannel === 'msedge') {
    const edgeExe = findEdgeExecutable();
    return {
      kind: 'msedge',
      channel: 'msedge',
      ...(edgeExe ? { executablePath: edgeExe } : {}),
    };
  }

  // Auto-detect order:
  // 1. Playwright bundled Chromium (only if executable exists on disk)
  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) {
      return { kind: 'playwright-chromium', executablePath: bundled };
    }
  } catch {
    // Playwright bundled chromium not installed.
  }

  // 2. System Chrome
  const chromeExe = findChromeExecutable();
  if (chromeExe) {
    return {
      kind: 'chrome',
      channel: 'chrome',
      executablePath: chromeExe,
    };
  }

  // 3. System Microsoft Edge
  const edgeExe = findEdgeExecutable();
  if (edgeExe) {
    return {
      kind: 'msedge',
      channel: 'msedge',
      executablePath: edgeExe,
    };
  }

  throw new BlindfoldError(
    'ERR_DRIVER_ERROR',
    'No Chromium-based browser found. Install Playwright Chromium, Google Chrome, or Microsoft Edge.',
  );
}

export function resolvePythonExecutable(preferredPath?: string): DetectedPython {
  const candidates = preferredPath
    ? [preferredPath]
    : ['python', 'py', 'python3'];

  for (const cmd of candidates) {
    try {
      const args = cmd === 'py' ? ['-3', '--version'] : ['--version'];
      const output = execFileSync(cmd, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 4000,
      }).trim();
      if (output.toLowerCase().startsWith('python 3')) {
        return {
          command: cmd,
          version: output,
        };
      }
    } catch {
      // Try next candidate.
    }
  }

  throw new BlindfoldError(
    'ERR_DRIVER_ERROR',
    'Python 3 executable not found in PATH.',
  );
}

export function getPackageScriptPath(scriptRelativeName: string): string {
  const scriptUrl = new URL(`../../scripts/${scriptRelativeName}`, import.meta.url);
  const resolved = fileURLToPath(scriptUrl);
  if (!fs.existsSync(resolved)) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Required helper script missing: ${resolved}`,
    );
  }
  return resolved;
}
