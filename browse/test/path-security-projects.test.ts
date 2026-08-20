/**
 * WRITE-allowlist widening + hardening (path-security.ts).
 *
 * Pins: writes may reach $GSTACK_HOME/projects (incl. not-yet-created nested dirs);
 * reads do NOT widen; ~/.gstack root and its security files stay blocked; dangling
 * symlinks are rejected. The GSTACK_HOME env is set BEFORE importing so the module's
 * call-time resolution picks it up (validateOutputPath reads env per-call).
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// A temp GSTACK_HOME OUTSIDE os.tmpdir() and cwd — otherwise a projects dir placed
// under /tmp is already read-safe (TEMP_DIR), making the "reads don't widen" assertion
// vacuous. Home dir is the realistic ~/.gstack location and is neither TEMP_DIR nor cwd.
const TMP_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.gstack-paths-test-')));
const PROJECTS = path.join(TMP_HOME, 'projects');
const prevHome = process.env.GSTACK_HOME;
process.env.GSTACK_HOME = TMP_HOME;

// Import AFTER setting the env (module reads env at call time regardless, but be explicit).
import { validateOutputPath, validateReadPath } from '../src/path-security';

afterAll(() => {
  if (prevHome === undefined) delete process.env.GSTACK_HOME;
  else process.env.GSTACK_HOME = prevHome;
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch {}
});

describe('validateOutputPath — projects widening', () => {
  test('allows a write into a NOT-YET-CREATED nested projects path (slug + designs both missing)', () => {
    // The real first-use case: neither <slug>/ nor designs/ exists. The old two-level
    // ENOENT fallback rejected this even though it is inside the allowlist.
    const target = path.join(PROJECTS, 'never-created-slug', 'designs', 'shot.png');
    expect(fs.existsSync(path.dirname(target))).toBe(false);
    expect(() => validateOutputPath(target)).not.toThrow();
  });

  test('still allows /tmp and cwd (unchanged)', () => {
    expect(() => validateOutputPath(path.join(os.tmpdir(), 'x.png'))).not.toThrow();
    expect(() => validateOutputPath(path.join(process.cwd(), 'x.png'))).not.toThrow();
  });

  test('blocks ~/.gstack root and its sensitive siblings (only projects/ is widened)', () => {
    expect(() => validateOutputPath(path.join(TMP_HOME, 'config.yaml'))).toThrow(/Path must be within/);
    expect(() => validateOutputPath(path.join(TMP_HOME, 'security', 'egress.jsonl'))).toThrow(/Path must be within/);
    expect(() => validateOutputPath(path.join(TMP_HOME, 'ngrok.env'))).toThrow(/Path must be within/);
  });

  test('projects-evil sibling does not prefix-collide with projects', () => {
    expect(() => validateOutputPath(path.join(TMP_HOME, 'projects-evil', 'x.png'))).toThrow(/Path must be within/);
  });

  test('blocks arbitrary outside paths', () => {
    expect(() => validateOutputPath('/etc/cron.d/x.png')).toThrow(/Path must be within/);
  });

  test('rejects a dangling symlink planted at a safe output path', () => {
    const link = path.join(os.tmpdir(), `dangle-${process.pid}-${Date.now()}.png`);
    try { fs.unlinkSync(link); } catch {}
    fs.symlinkSync('/nonexistent-target/evil.png', link);
    try {
      expect(() => validateOutputPath(link)).toThrow(/Path must be within/);
    } finally {
      try { fs.unlinkSync(link); } catch {}
    }
  });
});

describe('validateReadPath — reads do NOT widen', () => {
  test('a projects path is NOT readable (read allowlist stays [TEMP_DIR, cwd])', () => {
    fs.mkdirSync(PROJECTS, { recursive: true });
    const f = path.join(PROJECTS, 'decisions.jsonl');
    fs.writeFileSync(f, '{}');
    expect(() => validateReadPath(f)).toThrow(/Path must be within/);
  });

  test('reads under /tmp still allowed', () => {
    const f = path.join(os.tmpdir(), `read-${process.pid}.txt`);
    fs.writeFileSync(f, 'x');
    try {
      expect(() => validateReadPath(f)).not.toThrow();
    } finally {
      try { fs.unlinkSync(f); } catch {}
    }
  });
});
