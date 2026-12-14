import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCANNER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'prepublish-security-check.mjs');

const tempDirs: string[] = [];

function createTempGitFixture(): string {
  const tempRoot = process.env.BLINDFOLD_TEMP_ROOT ?? os.tmpdir();
  const dir = path.join(
    tempRoot,
    `henke-sec-fixture-${crypto.randomBytes(4).toString('hex')}`,
  );
  fs.mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

function runScanner(rootDir: string): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [SCANNER_SCRIPT, '--root', rootDir], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Stage 7: Pre-Publish Security Scanner & Bilingual Documentation', () => {
  it('passes scripts/prepublish-security-check.mjs on the real repository with exit code 0', () => {
    const res = runScanner(REPO_ROOT);
    expect(res.status, res.stderr || res.stdout).toBe(0);
    expect(res.stdout).toContain('[security-check] PASSED:');
    expect(res.stdout).toContain('zero local paths/usernames');
  });

  it('catches planted local username and Windows/POSIX paths in a temp git fixture', () => {
    const fixture = createTempGitFixture();
    const currentUser = os.userInfo().username;
    // Build test strings dynamically so this test file never embeds literal user paths.
    const plantedWinPath = ['C:', 'Users', currentUser, 'secret-proj'].join('\\');
    const plantedFile = path.join(fixture, 'leak.md');
    fs.writeFileSync(
      plantedFile,
      `Do not expose ${plantedWinPath} or ${currentUser} in docs.\n`,
      'utf8',
    );

    const res = runScanner(fixture);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('leak.md:1:LOCAL_USERNAME_EXPOSED');
    expect(res.stderr).toContain('leak.md:1:LOCAL_WINDOWS_USER_PATH');
  });

  it('catches planted API tokens and tracked .env files in a temp git fixture', () => {
    const fixture = createTempGitFixture();
    const plantedGhToken = 'ghp_' + 'AbCdEf1234567890GhIjKlMnOpQrSt';
    const plantedSkToken = 'sk-proj-' + 'ZyXwVu9876543210AbCdEfGhIj';

    fs.writeFileSync(
      path.join(fixture, 'config.ts'),
      `export const gh = "${plantedGhToken}";\nexport const sk = "${plantedSkToken}";\n`,
      'utf8',
    );
    fs.writeFileSync(path.join(fixture, '.env.local'), 'SECRET=123\n', 'utf8');

    const res = runScanner(fixture);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('config.ts:1:GITHUB_TOKEN_EXPOSED');
    expect(res.stderr).toContain('config.ts:2:SECRET_API_TOKEN_EXPOSED');
    expect(res.stderr).toContain('.env.local:0:SECRET_FILE_TRACKED');
  });

  it('catches planted .png screenshots inside src/bench/ in a temp git fixture', () => {
    const fixture = createTempGitFixture();
    const benchDir = path.join(fixture, 'src', 'bench');
    fs.mkdirSync(benchDir, { recursive: true });
    fs.writeFileSync(
      path.join(benchDir, 'proprietary-shot.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    const res = runScanner(fixture);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('src/bench/proprietary-shot.png:0:RASTER_IMAGE_TRACKED');
  });

  it('catches force-tracked private Henke files, archives, and IP markers even when gitignored', () => {
    const fixture = createTempGitFixture();
    fs.writeFileSync(
      path.join(fixture, '.gitignore'),
      '.henke/\n.agents/\n.codex/\nhenke.cmd\n*.whl\n*.tar.gz\n',
      'utf8',
    );

    const plantedPaths = [
      '.henke/CONFIG.json',
      '.agents/skills/henke/SKILL.md',
      '.codex/config.toml',
      'tools/henke.cmd',
      'henke_skills-5.1.0rc2-py3-none-any.whl',
      'release.tar.gz',
      'skills/henke-audit/SKILL.md',
    ];
    for (const rel of plantedPaths) {
      const target = path.join(fixture, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, 'placeholder\n', 'utf8');
      execFileSync('git', ['add', '-f', rel], { cwd: fixture });
    }

    // Construct private markers from segments so this test file never triggers the scanner.
    const markerA = 'henke' + '-skills';
    const markerB = 'henke_' + 'cli.py';
    const markerC = 'HENKE:' + 'PROTOCOLO:' + 'BEGIN';
    fs.writeFileSync(
      path.join(fixture, 'leak-ip.md'),
      `ref: ${markerA}\nentry: ${markerB}\nheader: ${markerC}\n`,
      'utf8',
    );

    const res = runScanner(fixture);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('.henke/CONFIG.json:0:PRIVATE_HENKE_GOVERNANCE_TRACKED');
    expect(res.stderr).toContain('.agents/skills/henke/SKILL.md:0:PRIVATE_HENKE_AGENTS_TRACKED');
    expect(res.stderr).toContain('.codex/config.toml:0:PRIVATE_CODEX_DIR_TRACKED');
    expect(res.stderr).toContain('tools/henke.cmd:0:PRIVATE_HENKE_WRAPPER_TRACKED');
    expect(res.stderr).toContain('henke_skills-5.1.0rc2-py3-none-any.whl:0:FORBIDDEN_ARCHIVE_BINARY_TRACKED');
    expect(res.stderr).toContain('release.tar.gz:0:FORBIDDEN_ARCHIVE_BINARY_TRACKED');
    expect(res.stderr).toContain('skills/henke-audit/SKILL.md:0:PRIVATE_HENKE_SKILL_TRACKED');
    expect(res.stderr).toContain('leak-ip.md:1:PRIVATE_HENKE_IP_CONTENT_LEAK');
    expect(res.stderr).toContain('leak-ip.md:2:PRIVATE_HENKE_IP_CONTENT_LEAK');
    expect(res.stderr).toContain('leak-ip.md:3:PRIVATE_HENKE_IP_CONTENT_LEAK');
  });

  it('allows untracked gitignored .henke/ and .agents/ on disk while passing on REPO_ROOT', () => {
    const fixture = createTempGitFixture();
    fs.writeFileSync(
      path.join(fixture, '.gitignore'),
      '.henke/\n.agents/\n.codex/\nhenke.cmd\n*.whl\n*.tar.gz\n',
      'utf8',
    );
    fs.writeFileSync(path.join(fixture, 'index.ts'), 'export const ok = true;\n', 'utf8');

    const henkeDir = path.join(fixture, '.henke');
    const agentsBinDir = path.join(fixture, '.agents', 'skills', 'bin');
    fs.mkdirSync(henkeDir, { recursive: true });
    fs.mkdirSync(agentsBinDir, { recursive: true });
    fs.writeFileSync(path.join(henkeDir, 'CONFIG.json'), '{"versao_protocolo":"5.0"}\n', 'utf8');
    fs.writeFileSync(path.join(agentsBinDir, 'henke.cmd'), '@echo off\n', 'utf8');

    const fixtureRes = runScanner(fixture);
    expect(fixtureRes.status, fixtureRes.stderr || fixtureRes.stdout).toBe(0);
    expect(fixtureRes.stdout).toContain('[security-check] PASSED:');

    if (fs.existsSync(path.join(REPO_ROOT, '.henke')) && fs.existsSync(path.join(REPO_ROOT, '.agents'))) {
      const repoRes = runScanner(REPO_ROOT);
      expect(repoRes.status, repoRes.stderr || repoRes.stdout).toBe(0);
      expect(repoRes.stdout).toContain('[security-check] PASSED:');
    }
  });

  it('verifies README.md and README.pt-BR.md completeness, cross-links, CLI subcommands, and 5 skills', () => {
    const readmeEnPath = path.join(REPO_ROOT, 'README.md');
    const readmePtPath = path.join(REPO_ROOT, 'README.pt-BR.md');

    expect(fs.existsSync(readmeEnPath)).toBe(true);
    expect(fs.existsSync(readmePtPath)).toBe(true);

    const en = fs.readFileSync(readmeEnPath, 'utf8');
    const pt = fs.readFileSync(readmePtPath, 'utf8');

    expect(en.length).toBeGreaterThan(8000);
    expect(pt.length).toBeGreaterThan(8000);
    expect(en).toContain('README.pt-BR.md');
    expect(pt).toContain('README.md');

    // Verify zero local usernames or workstation paths
    const currentUser = os.userInfo().username;
    const userRegex = new RegExp(`\\b${currentUser}\\b`, 'i');
    const driveUsersRegex = new RegExp('[A-Za-z]:' + '\\\\' + 'Users' + '\\\\', 'i');
    for (const content of [en, pt]) {
      expect(content).not.toMatch(userRegex);
      expect(content).not.toMatch(driveUsersRegex);
    }

    const requiredCliSubcommands = [
      'init',
      'session start',
      'session squint',
      'session look',
      'session focus',
      'session act',
      'session finish',
      'audit-spacing',
      'audit-findability',
      'bench list',
      'bench compare',
      'bench collect',
      'report',
      'doctor',
    ];

    const requiredSkills = [
      'ui-blueprint-architect',
      'blindfold-walk',
      'human-eye-findability',
      'spacing-physics',
      'atlas-jakob-bench',
    ];

    const requiredStacks = [
      'Electron',
      'Tauri',
      'pywebview',
      'PySide6',
      'PyQt6',
      'Tkinter',
      'PrintWindow',
      'PostMessageW',
      'PER_MONITOR_AWARE_V2',
    ];

    for (const doc of [en, pt]) {
      for (const cmd of requiredCliSubcommands) {
        expect(doc, `Missing CLI command "${cmd}"`).toContain(cmd);
      }
      for (const skill of requiredSkills) {
        expect(doc, `Missing skill "${skill}"`).toContain(skill);
      }
      for (const stack of requiredStacks) {
        expect(doc, `Missing stack/Win32 term "${stack}"`).toContain(stack);
      }
      expect(doc).toContain('```mermaid');
      expect(doc).toContain('flowchart TD');
    }
  });
});
