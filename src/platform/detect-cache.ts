import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPhotoshopMcpHomeDir } from '../utils/export-paths.js';

export const PHOTOSHOP_DETECT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const STORE_FILE = 'photoshop-detect-cache.json';

export interface PhotoshopDetectCacheRecord {
  version: string;
  path: string;
  appName?: string;
  detectedAt: number;
}

function storePath(): string {
  return join(getPhotoshopMcpHomeDir(), STORE_FILE);
}

export function readPhotoshopDetectCache(now = Date.now()): PhotoshopDetectCacheRecord | null {
  if (process.env.PHOTOSHOP_PATH?.trim()) return null;
  try {
    const raw = JSON.parse(readFileSync(storePath(), 'utf8')) as Partial<PhotoshopDetectCacheRecord>;
    if (
      !raw ||
      typeof raw.path !== 'string' ||
      typeof raw.version !== 'string' ||
      typeof raw.detectedAt !== 'number'
    ) {
      return null;
    }
    if (now - raw.detectedAt > PHOTOSHOP_DETECT_CACHE_TTL_MS) return null;
    if (!existsSync(raw.path)) return null;
    return {
      path: raw.path,
      version: raw.version,
      detectedAt: raw.detectedAt,
      ...(typeof raw.appName === 'string' ? { appName: raw.appName } : {}),
    };
  } catch {
    return null;
  }
}

export function writePhotoshopDetectCache(
  info: { version: string; path: string; appName?: string },
  now = Date.now()
): void {
  if (process.env.PHOTOSHOP_PATH?.trim()) return;
  try {
    mkdirSync(getPhotoshopMcpHomeDir(), { recursive: true, mode: 0o700 });
    const record: PhotoshopDetectCacheRecord = {
      version: info.version,
      path: info.path,
      detectedAt: now,
      ...(info.appName ? { appName: info.appName } : {}),
    };
    writeFileSync(storePath(), JSON.stringify(record), { mode: 0o600 });
  } catch {
    // Best-effort cache only; never fail detection on read-only/sandboxed home dir
  }
}
