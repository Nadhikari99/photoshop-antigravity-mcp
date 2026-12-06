import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, relative, resolve } from 'node:path';

const EXPORTS_SUBDIR = 'exports';

export function getPhotoshopMcpHomeDir(): string {
  const env = process.env.PHOTOSHOP_MCP_HOME?.trim();
  if (env) return env;
  return join(homedir(), '.photoshop-antigravity-mcp');
}

export function getPhotoshopExportsDir(): string {
  const dir = join(getPhotoshopMcpHomeDir(), EXPORTS_SUBDIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function normalizeExt(ext: string): string {
  const e = ext.replace(/^\.+/, '').toLowerCase();
  return e || 'bin';
}

function assertResolvedUnderExports(exportsDir: string, resolved: string): void {
  const rel = relative(exportsDir, resolved);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Resolved path escapes exports directory');
  }
}

/**
 * Resolve a save/export path: defaults under ~/.photoshop-antigravity-mcp/exports/
 * unless an absolute path is explicitly provided.
 */
export function resolveExportPath(userPath: string | undefined, ext: string): string {
  const exportsDir = getPhotoshopExportsDir();
  const dotExt = `.${normalizeExt(ext)}`;

  const trimmed = userPath?.trim();
  if (!trimmed) {
    const base = `ps-export-${Date.now()}-${randomBytes(4).toString('hex')}${dotExt}`;
    return join(exportsDir, base);
  }

  if (isAbsolute(trimmed)) {
    return normalize(trimmed);
  }

  const resolved = resolve(exportsDir, trimmed);
  assertResolvedUnderExports(exportsDir, resolved);
  return resolved;
}
