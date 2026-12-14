#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_REPO_BYTES = 10 * 1024 * 1024; // 10 MB

const RASTER_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
  '.gif',
]);

const TEXT_SCAN_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.txt',
  '.html',
  '.css',
  '.qss',
  '.scss',
  '.py',
  '.yml',
  '.yaml',
  '.toml',
  '.sh',
  '.ps1',
  '.bat',
  '.cmd',
  '.svg',
]);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseRootArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && i + 1 < argv.length) {
      return path.resolve(argv[i + 1]);
    }
    if (argv[i] && argv[i].startsWith('--root=')) {
      return path.resolve(argv[i].slice('--root='.length));
    }
  }
  return process.cwd();
}

function runGitLsFiles(rootDir, args) {
  const stdout = execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return stdout
    .split('\0')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function listPublishableFiles(rootDir) {
  try {
    const cached = runGitLsFiles(rootDir, ['ls-files', '--cached', '-z']);
    const unignored = runGitLsFiles(rootDir, [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
    ]);
    return [...new Set([...cached, ...unignored])].sort();
  } catch (err) {
    throw new Error(
      `Failed to enumerate publishable files via git ls-files in ${rootDir}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function isLikelyTextFile(relPath) {
  const base = path.basename(relPath).toLowerCase();
  if (base === 'license' || base === 'readme' || base === '.gitignore') {
    return true;
  }
  const ext = path.extname(relPath).toLowerCase();
  return TEXT_SCAN_EXTENSIONS.has(ext);
}

function buildRules() {
  // Construct patterns from segments so this scanner never triggers false positives on its own source.
  const winDrivePrefix = '[A-Za-z]:' + '(?:\\\\|/)';
  const winUsersRegex = new RegExp(
    winDrivePrefix + 'Users' + '(?:\\\\|/)' + '[^\\\\/\\s"\'`,;)]+',
    'gi',
  );
  const macUsersRegex = new RegExp('(?:^|[\\s"\'(=`,])/Users/[A-Za-z0-9._-]+', 'g');
  const linuxHomeRegex = new RegExp('(?:^|[\\s"\'(=`,])/home/[A-Za-z0-9._-]+', 'g');
  const localRepoRegex = new RegExp(
    winDrivePrefix + '(?:' + 'Repositorios' + '|' + 'Temp' + '(?:\\\\|/)' + 'henke-blindfold' + ')',
    'gi',
  );

  const privateKeyRegex = new RegExp(
    '-----' + 'BEGIN ' + '(?:RSA |EC |DSA |OPENSSH |PGP )?' + 'PRIVATE KEY' + '-----',
  );
  const githubTokenRegex = new RegExp(
    '(?:gh' + '[opusr]_[A-Za-z0-9_]{20,}|github_' + 'pat_[A-Za-z0-9_]{20,})',
  );
  const awsAccessKeyRegex = new RegExp('AKIA' + '[0-9A-Z]{16}');
  const skTokenRegex = new RegExp(
    '\\bsk-' + '(?:proj-|ant-)?[A-Za-z0-9_-]{20,}',
  );

  const privateIpMarkers = [
    'henke' + '-skills',
    'henke_' + 'cli.py',
    'HENKE:' + 'PROTOCOLO:' + 'BEGIN',
  ];
  const privateIpRegex = new RegExp(
    privateIpMarkers.map(escapeRegex).join('|'),
    'i',
  );

  let currentUser = '';
  try {
    currentUser = os.userInfo().username ?? '';
  } catch {
    currentUser = process.env.USERNAME ?? process.env.USER ?? '';
  }
  const trimmedUser = currentUser.trim();
  const userWordRegex =
    trimmedUser.length >= 2
      ? new RegExp(
          `(?<![A-Za-z0-9_])${escapeRegex(trimmedUser)}(?![A-Za-z0-9_])`,
          'i',
        )
      : null;

  return {
    trimmedUser,
    userWordRegex,
    winUsersRegex,
    macUsersRegex,
    linuxHomeRegex,
    localRepoRegex,
    privateKeyRegex,
    githubTokenRegex,
    awsAccessKeyRegex,
    skTokenRegex,
    privateIpRegex,
  };
}

function stripCanonicalAttributionTokens(line) {
  return line
    .replace(/\berickhenke2-eng\b/gi, ' ')
    .replace(/\bErick\s+Henke\b/gi, ' ')
    .replace(/\bErickHenke\b/gi, ' ');
}

function extractYamlFrontmatter(content) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  return match ? match[1] : null;
}

function checkProprietaryLicenseGates(normalizedRel, content, violations) {
  const lowerRel = normalizedRel.toLowerCase();

  if (lowerRel === 'package.json') {
    try {
      const parsed = JSON.parse(content);
      const lic = typeof parsed.license === 'string' ? parsed.license : '';
      if (/\bmit\b/i.test(lic)) {
        violations.push({
          file: normalizedRel,
          line: 1,
          rule: 'MIT_LICENSE_FORBIDDEN',
          detail: `package.json "license" must be "SEE LICENSE IN LICENSE", got "${lic}"`,
        });
      } else if (lic !== 'SEE LICENSE IN LICENSE') {
        violations.push({
          file: normalizedRel,
          line: 1,
          rule: 'PROPRIETARY_LICENSE_REQUIRED',
          detail: `package.json "license" must be "SEE LICENSE IN LICENSE", got "${lic}"`,
        });
      }
    } catch (err) {
      violations.push({
        file: normalizedRel,
        line: 1,
        rule: 'PROPRIETARY_LICENSE_REQUIRED',
        detail: `Invalid package.json JSON: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return;
  }

  if (lowerRel === 'license') {
    const trimmed = content.trimStart();
    if (
      trimmed.startsWith('MIT License') ||
      !content.includes('HENKE BLINDFOLDED UI/UX PROPRIETARY FREE-USE LICENSE') ||
      !content.includes('Copyright (c) 2026 Erick Henke')
    ) {
      violations.push({
        file: normalizedRel,
        line: 1,
        rule: 'PROPRIETARY_LICENSE_REQUIRED',
        detail:
          'LICENSE must declare HENKE BLINDFOLDED UI/UX PROPRIETARY FREE-USE LICENSE and Copyright (c) 2026 Erick Henke',
      });
    }
    return;
  }

  if (/^skills\/[^/]+\/skill\.md$/i.test(normalizedRel)) {
    const fm = extractYamlFrontmatter(content);
    const licenseLine = fm
      ? fm
          .split(/\r?\n/)
          .find((ln) => /^\s*license\s*:/i.test(ln))
      : undefined;
    if (
      !licenseLine ||
      !licenseLine.includes('Proprietary Free-Use') ||
      !licenseLine.includes('Copyright (c) 2026 Erick Henke')
    ) {
      violations.push({
        file: normalizedRel,
        line: 1,
        rule: 'SKILL_LICENSE_HEADER_MISSING',
        detail:
          'SKILL.md YAML frontmatter must include license: containing "Proprietary Free-Use" and "Copyright (c) 2026 Erick Henke"',
      });
    }
    return;
  }

  if (lowerRel === 'readme.md' || lowerRel === 'readme.pt-br.md') {
    if (
      /License-MIT/i.test(content) ||
      /Licen%C3%A7a-MIT/i.test(content) ||
      !content.includes('Copyright (c) 2026 Erick Henke')
    ) {
      violations.push({
        file: normalizedRel,
        line: 1,
        rule: 'README_MIT_BADGE_FORBIDDEN',
        detail:
          'README must not contain MIT license badge and must include Copyright (c) 2026 Erick Henke',
      });
    }
  }
}

function checkGate0TrackedPath(normalizedRel, baseName) {
  const lowerRel = normalizedRel.toLowerCase();
  const hits = [];

  if (
    lowerRel === '.henke' ||
    lowerRel.startsWith('.henke/') ||
    lowerRel.includes('/.henke/') ||
    lowerRel.endsWith('/.henke')
  ) {
    hits.push({
      file: normalizedRel,
      line: 0,
      rule: 'PRIVATE_HENKE_GOVERNANCE_TRACKED',
      detail: `Private Henke governance directory/file must not be tracked: ${normalizedRel}`,
    });
  }

  if (
    lowerRel === '.agents' ||
    lowerRel.startsWith('.agents/') ||
    lowerRel.includes('/.agents/') ||
    lowerRel.endsWith('/.agents')
  ) {
    hits.push({
      file: normalizedRel,
      line: 0,
      rule: 'PRIVATE_HENKE_AGENTS_TRACKED',
      detail: `Private .agents directory/file must not be tracked: ${normalizedRel}`,
    });
  }

  if (
    lowerRel === '.codex' ||
    lowerRel.startsWith('.codex/') ||
    lowerRel.includes('/.codex/') ||
    lowerRel.endsWith('/.codex')
  ) {
    hits.push({
      file: normalizedRel,
      line: 0,
      rule: 'PRIVATE_CODEX_DIR_TRACKED',
      detail: `Private .codex directory/file must not be tracked: ${normalizedRel}`,
    });
  }

  if (baseName === 'henke.cmd') {
    hits.push({
      file: normalizedRel,
      line: 0,
      rule: 'PRIVATE_HENKE_WRAPPER_TRACKED',
      detail: `Private henke.cmd wrapper must not be tracked: ${normalizedRel}`,
    });
  }

  if (
    lowerRel.endsWith('.whl') ||
    lowerRel.endsWith('.tgz') ||
    lowerRel.endsWith('.tar.gz')
  ) {
    hits.push({
      file: normalizedRel,
      line: 0,
      rule: 'FORBIDDEN_ARCHIVE_BINARY_TRACKED',
      detail: `Forbidden archive/wheel binary must not be tracked: ${normalizedRel}`,
    });
  }

  if (lowerRel.startsWith('skills/henke-') || lowerRel.includes('/skills/henke-')) {
    hits.push({
      file: normalizedRel,
      line: 0,
      rule: 'PRIVATE_HENKE_SKILL_TRACKED',
      detail: `Private Henke skill must not be tracked in public repo: ${normalizedRel}`,
    });
  }

  return hits;
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function runSecurityCheck(rootDir) {
  const files = listPublishableFiles(rootDir);
  const rules = buildRules();
  const violations = [];
  let totalBytes = 0;
  const fileSizes = [];

  for (const relPath of files) {
    const normalizedRel = relPath.replace(/\\/g, '/');
    const baseName = path.basename(normalizedRel).toLowerCase();
    const ext = path.extname(normalizedRel).toLowerCase();

    // Gate 0 (Fatal EXIT 1): block private Henke governance, wrappers, archives, and private skills
    const gate0Violations = checkGate0TrackedPath(normalizedRel, baseName);
    if (gate0Violations.length > 0) {
      violations.push(...gate0Violations);
    }

    const fullPath = path.join(rootDir, relPath);
    if (!fs.existsSync(fullPath)) {
      continue;
    }
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) {
      continue;
    }
    totalBytes += stat.size;
    fileSizes.push({ path: normalizedRel, size: stat.size });

    if (gate0Violations.length > 0) {
      continue;
    }

    // Gate 2 (file name level): block tracked .env*, *.pem, *.key
    if (
      baseName === '.env' ||
      baseName.startsWith('.env.') ||
      ext === '.pem' ||
      ext === '.key'
    ) {
      violations.push({
        file: normalizedRel,
        line: 0,
        rule: 'SECRET_FILE_TRACKED',
        detail: `Forbidden secret/env file tracked for publish: ${normalizedRel}`,
      });
    }

    // Gate 3: Zero raster screenshots / images tracked anywhere in repo
    if (RASTER_IMAGE_EXTENSIONS.has(ext)) {
      violations.push({
        file: normalizedRel,
        line: 0,
        rule: 'RASTER_IMAGE_TRACKED',
        detail: `Proprietary/raster image (${ext}) must not be tracked in git: ${normalizedRel}`,
      });
      continue;
    }

    if (!isLikelyTextFile(normalizedRel)) {
      continue;
    }

    const content = fs.readFileSync(fullPath, 'utf8');
    checkProprietaryLicenseGates(normalizedRel, content, violations);
    const lines = content.split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx++) {
      const lineNum = idx + 1;
      const line = lines[idx];
      const lineWithoutAttribution = stripCanonicalAttributionTokens(line);

      // Gate 1: Zero local usernames & local paths
      if (rules.userWordRegex && rules.userWordRegex.test(lineWithoutAttribution)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'LOCAL_USERNAME_EXPOSED',
          detail: 'Matched local OS username in publishable file',
        });
      }

      rules.winUsersRegex.lastIndex = 0;
      if (rules.winUsersRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'LOCAL_WINDOWS_USER_PATH',
          detail: 'Matched local Windows user directory path',
        });
      }

      rules.macUsersRegex.lastIndex = 0;
      if (rules.macUsersRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'LOCAL_MAC_USER_PATH',
          detail: 'Matched local macOS /Users/ directory path',
        });
      }

      rules.linuxHomeRegex.lastIndex = 0;
      if (rules.linuxHomeRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'LOCAL_LINUX_HOME_PATH',
          detail: 'Matched local Linux /home/ directory path',
        });
      }

      rules.localRepoRegex.lastIndex = 0;
      if (rules.localRepoRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'LOCAL_DEV_PATH_EXPOSED',
          detail: 'Matched local development workspace/temp path',
        });
      }

      // Gate 2 (content level): Zero secrets / tokens / private keys
      if (rules.privateKeyRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'PRIVATE_KEY_CONTENT',
          detail: 'Detected private key block header',
        });
      }
      if (rules.githubTokenRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'GITHUB_TOKEN_EXPOSED',
          detail: 'Detected GitHub token pattern',
        });
      }
      if (rules.awsAccessKeyRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'AWS_ACCESS_KEY_EXPOSED',
          detail: 'Detected AWS access key pattern',
        });
      }
      if (rules.skTokenRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'SECRET_API_TOKEN_EXPOSED',
          detail: 'Detected sk-* API secret token pattern',
        });
      }
      if (rules.privateIpRegex.test(line)) {
        violations.push({
          file: normalizedRel,
          line: lineNum,
          rule: 'PRIVATE_HENKE_IP_CONTENT_LEAK',
          detail: 'Detected private Henke IP marker in publishable file',
        });
      }
    }
  }

  // Gate 4: Lean repository size (< 10 MB)
  if (totalBytes >= MAX_REPO_BYTES) {
    violations.push({
      file: '.',
      line: 0,
      rule: 'REPO_SIZE_LIMIT_EXCEEDED',
      detail: `Publishable repository size ${formatBytes(totalBytes)} (${totalBytes} bytes) >= 10.00 MB limit`,
    });
  }

  const topLargest = [...fileSizes]
    .sort((a, b) => b.size - a.size)
    .slice(0, 5);

  return {
    rootDir,
    fileCount: files.length,
    totalBytes,
    violations,
    topLargest,
  };
}

const rootDir = parseRootArg(process.argv.slice(2));
const result = runSecurityCheck(rootDir);

process.stdout.write(
  `[security-check] Scanned ${result.fileCount} publishable file(s) in ${result.rootDir}\n`,
);
process.stdout.write(
  `[security-check] Total size: ${formatBytes(result.totalBytes)} (${result.totalBytes} bytes / max 10.00 MB)\n`,
);
if (result.topLargest.length > 0) {
  process.stdout.write('[security-check] Largest tracked files:\n');
  for (const item of result.topLargest) {
    process.stdout.write(`  - ${item.path}: ${formatBytes(item.size)}\n`);
  }
}

if (result.violations.length > 0) {
  process.stderr.write(
    `[security-check] FAILED with ${result.violations.length} violation(s):\n`,
  );
  for (const v of result.violations) {
    process.stderr.write(`  ${v.file}:${v.line}:${v.rule} - ${v.detail}\n`);
  }
  process.exit(1);
}

process.stdout.write(
  '[security-check] PASSED: zero local paths/usernames, zero secrets, zero raster images, size < 10 MB.\n',
);
process.exit(0);
