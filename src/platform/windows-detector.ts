import { exec } from 'node:child_process';
import { access, constants, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Logger } from '../utils/logger.js';
import type { PhotoshopInfo } from './connection.js';

const execAsync = promisify(exec);

interface RegistryEntry {
  numericVersion: number;
  version: string;
  path: string;
}

export function parseRegistryPhotoshopEntries(stdout: string): RegistryEntry[] {
  const entries: RegistryEntry[] = [];
  const lines = stdout.split(/\r?\n/);

  let currentVersion = '';
  for (const line of lines) {
    const versionMatch = line.match(/Photoshop\\(\d+(?:\.\d+)?)/i);
    if (versionMatch) {
      currentVersion = versionMatch[1];
    }
    const pathMatch = line.match(/ApplicationPath\s+REG_SZ\s+(.+)/i);
    if (pathMatch && currentVersion) {
      const numericVersion = Number.parseFloat(currentVersion);
      entries.push({
        numericVersion: Number.isFinite(numericVersion) ? numericVersion : 0,
        version: currentVersion,
        path: pathMatch[1].trim(),
      });
    }
  }

  return entries.sort((a, b) => b.numericVersion - a.numericVersion);
}

export class WindowsDetector {
  private readonly logger = new Logger('WindowsDetector');

  async detect(): Promise<PhotoshopInfo> {
    this.logger.info('Detecting Photoshop on Windows...');

    const envPath = process.env.PHOTOSHOP_PATH?.trim();
    if (envPath) {
      const info = await this.checkPath(envPath);
      if (info) return info;
    }

    const registryInfo = await this.detectFromRegistry().catch((err) => {
      this.logger.warn('Registry detection failed:', err);
      return null;
    });
    if (registryInfo) return registryInfo;

    for (const candidate of await this.getCommonPaths()) {
      const info = await this.checkPath(candidate);
      if (info) return info;
    }

    throw new Error('Photoshop not found on this system');
  }

  private async detectFromRegistry(): Promise<PhotoshopInfo | null> {
    const registryPaths = [
      'HKLM\\SOFTWARE\\Adobe\\Photoshop',
      'HKLM\\SOFTWARE\\WOW6432Node\\Adobe\\Photoshop',
    ];

    for (const regPath of registryPaths) {
      try {
        const { stdout } = await execAsync(`reg query "${regPath}" /s`);
        const entries = parseRegistryPhotoshopEntries(stdout);
        for (const entry of entries) {
          const info = await this.checkPath(entry.path, entry.version);
          if (info) return info;
        }
      } catch {
        continue;
      }
    }

    const clsidPaths = [
      'HKCR\\CLSID\\{06870682-6f3c-4b97-9143-f03e85c0bd3e}\\LocalServer32',
      'HKCR\\Wow6432Node\\CLSID\\{06870682-6f3c-4b97-9143-f03e85c0bd3e}\\LocalServer32',
    ];

    for (const clsidPath of clsidPaths) {
      try {
        const { stdout } = await execAsync(`reg query "${clsidPath}" /ve`);
        const match = stdout.match(/REG_SZ\s+(.+\.exe)/i);
        if (match) {
          const exePath = match[1].trim().replace(/^"(.+)".*$/, '$1');
          const info = await this.checkPath(exePath);
          if (info) return info;
        }
      } catch {
        continue;
      }
    }

    return null;
  }

  private async getCommonPaths(): Promise<string[]> {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const candidates: string[] = [];

    // Dynamically scan Adobe folders first so future Photoshop years (2026, 2027, 2028+) work automatically.
    for (const base of [programFiles, programFilesX86]) {
      const adobeDir = join(base, 'Adobe');
      try {
        const dirs = await readdir(adobeDir, { withFileTypes: true });
        const psDirs = dirs
          .filter((d) => d.isDirectory() && /photoshop/i.test(d.name))
          .map((d) => d.name)
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const dirName of psDirs) {
          candidates.push(join(adobeDir, dirName, 'Photoshop.exe'));
        }
      } catch {
        // Directory missing or inaccessible
      }
    }

    for (let year = 2030; year >= 2012; year--) {
      candidates.push(
        `${programFiles}\\Adobe\\Adobe Photoshop ${year}\\Photoshop.exe`,
        `${programFiles}\\Adobe\\Adobe Photoshop (Beta)\\Photoshop.exe`,
        `${programFilesX86}\\Adobe\\Adobe Photoshop ${year}\\Photoshop.exe`,
        `${programFiles}\\Adobe\\Adobe Photoshop CC ${year}\\Photoshop.exe`
      );
    }

    candidates.push(
      `${programFiles}\\Adobe\\Adobe Photoshop CC\\Photoshop.exe`,
      `${programFiles}\\Adobe\\Photoshop CC\\Photoshop.exe`
    );

    return [...new Set(candidates)];
  }

  private async checkPath(rawPath: string, registryVersion?: string): Promise<PhotoshopInfo | null> {
    try {
      let cleanPath = rawPath.trim().replace(/^"|"$/g, '');
      if (!cleanPath.toLowerCase().endsWith('.exe')) {
        cleanPath = join(cleanPath, 'Photoshop.exe');
      }

      await access(cleanPath, constants.F_OK);
      const version = this.extractVersionFromPath(cleanPath, registryVersion);

      this.logger.info(`Found Photoshop (${version}) at: ${cleanPath}`);
      return {
        version,
        path: cleanPath,
        isRunning: false,
      };
    } catch {
      return null;
    }
  }

  private extractVersionFromPath(exePath: string, registryVersion?: string): string {
    const yearMatch = exePath.match(/(20\d{2})/);
    if (yearMatch) return yearMatch[1];
    if (registryVersion) return registryVersion;
    const versionMatch = exePath.match(/(\d+\.\d+)/);
    if (versionMatch) return versionMatch[1];
    return 'Unknown';
  }
}
