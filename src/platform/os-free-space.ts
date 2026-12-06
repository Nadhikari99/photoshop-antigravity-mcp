import { statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { parse } from 'node:path';

/** Return free bytes on the OS primary drive (Photoshop's default scratch disk), or null if unavailable. */
export async function readOsDriveFreeBytes(): Promise<number | null> {
  try {
    const root = process.platform === 'win32' ? parse(process.env.SystemDrive || homedir()).root || 'C:\\' : '/';
    const stats = await statfs(root);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}
