/**
 * Shared path validation — single source of truth for file path security.
 *
 * Previously duplicated across write-commands.ts, meta-commands.ts, and read-commands.ts.
 * All file I/O commands (screenshot, pdf, download, scrape, archive, eval) must
 * validate paths through these functions.
 *
 *   validateOutputPath(path)   — for writing files (screenshot, pdf, download, scrape, archive)
 *   validateReadPath(path)     — for reading files (eval)
 *   validateTempPath(path)     — for serving files to remote agents (GET /file, TEMP_DIR only)
 *
 * Security invariants:
 *   1. All paths resolved to absolute before checking
 *   2. Symlinks resolved to catch traversal via symlink inside safe dir
 *   3. SAFE_DIRECTORIES = [TEMP_DIR, cwd] — the READ allowlist (narrow)
 *   4. outputSafeDirs() = [TEMP_DIR, cwd, $GSTACK_HOME/projects] — the WRITE allowlist
 *   5. TEMP_ONLY = [TEMP_DIR] for remote file serving (prevents project file exfil)
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TEMP_DIR, isPathWithin } from './platform';

// Resolve safe directories through realpathSync to handle symlinks (e.g., macOS /tmp → /private/tmp)
// READ allowlist — deliberately narrow ([TEMP_DIR, cwd]). Widening reads would let a
// paired remote agent (goto file://, eval) or `upload` reach cross-project user data
// under ~/.gstack/projects, so reads never widen. See validateReadPath / upload.
export const SAFE_DIRECTORIES = [TEMP_DIR, process.cwd()].map(d => {
  try { return fs.realpathSync(d); } catch { return d; }
});

const TEMP_ONLY = [TEMP_DIR].map(d => {
  try { return fs.realpathSync(d); } catch { return d; }
});

/**
 * Realpath the DEEPEST EXISTING ancestor of `dir`, re-joining the not-yet-created
 * lexical tail. A screenshot's first write into ~/.gstack/projects/<slug>/designs/
 * targets a path where several ancestors don't exist yet; the old two-level ENOENT
 * fallback rejected it. Walking to the nearest existing ancestor also canonicalizes
 * symlinked home components (macOS /var→/private/var under a temp GSTACK_HOME) so the
 * allowlist entry and the target resolve through the same symlink.
 */
function realpathNearest(dir: string): string {
  let d = path.resolve(dir);
  const tail: string[] = [];
  // Guarded by root-detection (parent === d), so this cannot loop forever.
  for (;;) {
    try {
      const real = fs.realpathSync(d);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e;
      const parent = path.dirname(d);
      if (parent === d) return path.resolve(dir); // reached root; nothing exists
      tail.push(path.basename(d));
      d = parent;
    }
  }
}

/**
 * WRITE allowlist — [TEMP_DIR, cwd, $GSTACK_HOME/projects]. Env is read at call time
 * (not frozen at module load) so in-process tests and per-boot GSTACK_HOME both work;
 * the projects subtree is ADDED for writes only. NOT ~/.gstack root — that would expose
 * config.yaml, security/egress.jsonl (the hash chain), and ngrok.env to `--out` overwrite.
 * isPathWithin appends path.sep, so `projects` never prefix-collides with `projects-evil`.
 */
function outputSafeDirs(): string[] {
  const home = process.env.GSTACK_HOME || path.join(os.homedir(), '.gstack');
  const projects = path.join(home, 'projects');
  return [TEMP_DIR, process.cwd(), projects].map(realpathNearest);
}

/** Validate a file path for writing (screenshot, pdf, download, scrape, archive). */
export function validateOutputPath(filePath: string): void {
  const safeDirs = outputSafeDirs();
  const resolved = path.resolve(filePath);
  const reject = () => { throw new Error(`Path must be within: ${safeDirs.join(', ')}`); };

  // If the target is a symlink, resolve through it. A symlink at /tmp/evil.png →
  // /etc/crontab passes the parent-directory check (parent /tmp is safe) but the
  // write follows the link out of the allowlist.
  try {
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink()) {
      let realTarget: string;
      try {
        realTarget = fs.realpathSync(resolved);
      } catch {
        // Dangling symlink: realpath can't confirm where the write lands, and a
        // legitimate output path is never a symlink to a not-yet-existing target.
        // Swallowing ENOENT here let a planted `safe/x.png -> /etc/y` escape on the
        // subsequent O_CREAT write. Reject.
        reject(); return;
      }
      if (!safeDirs.some(dir => isPathWithin(realTarget, dir))) reject();
      return; // symlink target verified
    }
  } catch (e: any) {
    // ENOENT = nothing at this path yet, fall through to ancestor check
    if (e.code !== 'ENOENT') throw e;
  }

  // New file: check against the deepest existing ancestor so nested not-yet-created
  // dirs (projects/<slug>/designs/) validate correctly. Also handles /tmp → /private/tmp.
  const realDir = realpathNearest(path.dirname(resolved));
  const realResolved = path.join(realDir, path.basename(resolved));
  if (!safeDirs.some(dir => isPathWithin(realResolved, dir))) reject();
}

/** Validate a file path for reading (eval command). */
export function validateReadPath(filePath: string): void {
  const resolved = path.resolve(filePath);
  let realPath: string;
  try {
    realPath = fs.realpathSync(resolved);
  } catch (err: any) {
    if (err.code === 'ENOENT') {
      try {
        const dir = fs.realpathSync(path.dirname(resolved));
        realPath = path.join(dir, path.basename(resolved));
      } catch {
        realPath = resolved;
      }
    } else {
      throw new Error(`Cannot resolve real path: ${filePath} (${err.code})`);
    }
  }
  const isSafe = SAFE_DIRECTORIES.some(dir => isPathWithin(realPath, dir));
  if (!isSafe) {
    throw new Error(`Path must be within: ${SAFE_DIRECTORIES.join(', ')}`);
  }
}

/** Validate a file path for remote serving (GET /file). TEMP_DIR only, not cwd. */
export function validateTempPath(filePath: string): void {
  const resolved = path.resolve(filePath);
  let realPath: string;
  try {
    realPath = fs.realpathSync(resolved);
  } catch (err: any) {
    if (err.code === 'ENOENT') {
      throw new Error('File not found');
    }
    throw new Error(`Cannot resolve path: ${filePath}`);
  }
  const isSafe = TEMP_ONLY.some(dir => isPathWithin(realPath, dir));
  if (!isSafe) {
    throw new Error(`Path must be within: ${TEMP_ONLY.join(', ')} (remote file serving is restricted to temp directory)`);
  }
}

/** Escape special regex metacharacters in a user-supplied string to prevent ReDoS. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
