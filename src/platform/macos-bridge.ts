import { exec, spawn } from 'node:child_process';
import { access, constants, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Logger } from '../utils/logger.js';
import type { PhotoshopInfo } from './connection.js';
import type { ScriptExecutor } from './script-executor.js';
import { parseExtendScriptPayload } from '../utils/extendscript-result.js';
import {
  DEFAULT_SCRIPT_TIMEOUT_MS,
  QUEUE_WAIT_ALLOWANCE_MS,
  resolveScriptTimeoutMs,
} from './script-timeout.js';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { prefixExtendScriptBom } from '../utils/extendscript-file.js';

const execAsync = promisify(exec);

export class MacOSDetector {
  private readonly logger = new Logger('MacOSDetector');

  async detect(): Promise<PhotoshopInfo> {
    const envPath = process.env.PHOTOSHOP_PATH?.trim();
    if (envPath) {
      const info = await this.checkBundle(envPath);
      if (info) return info;
    }

    try {
      const entries = await readdir('/Applications', { withFileTypes: true });
      const psDirs = entries
        .filter((e) => e.isDirectory() && /^Adobe Photoshop/i.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

      for (const dir of psDirs) {
        const appDir = join('/Applications', dir);
        const sub = await readdir(appDir, { withFileTypes: true }).catch(() => []);
        const appBundle = sub.find((s) => s.name.endsWith('.app') && /photoshop/i.test(s.name));
        if (appBundle) {
          const info = await this.checkBundle(join(appDir, appBundle.name));
          if (info) return info;
        }
      }
    } catch (err) {
      this.logger.warn('macOS /Applications scan failed:', err);
    }

    throw new Error('Photoshop not found on macOS');
  }

  private async checkBundle(bundlePath: string): Promise<PhotoshopInfo | null> {
    try {
      await access(bundlePath, constants.F_OK);
      const yearMatch = bundlePath.match(/(20\d{2})/);
      const appName = bundlePath.split('/').pop()?.replace(/\.app$/i, '') || 'Adobe Photoshop';
      return {
        version: yearMatch ? yearMatch[1] : '2025',
        path: bundlePath,
        appName,
        isRunning: await this.checkIfRunning(),
      };
    } catch {
      return null;
    }
  }

  private async checkIfRunning(): Promise<boolean> {
    try {
      const { stdout } = await execAsync('pgrep -i "Adobe Photoshop"');
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }
}

export class MacOSExecutor implements ScriptExecutor {
  private readonly logger = new Logger('MacOSExecutor');
  private appPath = '/Applications/Adobe Photoshop 2026/Adobe Photoshop 2026.app';
  private queue: Array<{ cancelled: boolean; run: () => Promise<void> }> = [];
  private processing = false;

  setAppPath(path: string): void {
    this.appPath = path;
  }

  async execute(script: string, timeout?: number): Promise<unknown> {
    const timeoutMs = resolveScriptTimeoutMs(timeout);
    return new Promise((resolve, reject) => {
      const entry = {
        cancelled: false,
        run: async () => {
          clearTimeout(waitTimer);
          const result = await this.runOsascript(script, timeoutMs);
          resolve(result);
        },
      };
      const waitTimer = setTimeout(() => {
        entry.cancelled = true;
        reject(new Error(`Script timed out after ${timeoutMs + QUEUE_WAIT_ALLOWANCE_MS}ms waiting in queue`));
      }, timeoutMs + QUEUE_WAIT_ALLOWANCE_MS);
      this.queue.push(entry);
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next || next.cancelled) continue;
      try {
        await next.run();
      } catch (err) {
        this.logger.error('macOS script error:', err);
      }
    }
    this.processing = false;
  }

  private async runOsascript(script: string, timeoutMs = DEFAULT_SCRIPT_TIMEOUT_MS): Promise<unknown> {
    const jsxPath = join(tmpdir(), `psmcp-${process.pid}-${Date.now()}.jsx`);
    try {
      await writeFile(jsxPath, prefixExtendScriptBom(script), 'utf8');
      const escaped = jsxPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const target = this.appPath.replace(/"/g, '\\"');
      const appleScript = `tell application "${target}" to do javascript "$.evalFile('${escaped}')"`;
      const { stdout } = await execAsync(`osascript -e '${appleScript.replace(/'/g, "'\\''")}'`, {
        timeout: timeoutMs + 5000,
      });
      const trimmed = stdout.trim();
      if (trimmed.startsWith('ERROR:')) {
        throw new Error(trimmed.slice(6).trim());
      }
      return parseExtendScriptPayload(trimmed);
    } finally {
      await unlink(jsxPath).catch(() => undefined);
    }
  }

  async isPhotoshopRunning(): Promise<boolean> {
    try {
      const { stdout } = await execAsync('pgrep -i "Adobe Photoshop"');
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }

  async launchPhotoshop(photoshopPath: string): Promise<void> {
    spawn('open', ['-a', photoshopPath], { detached: true, stdio: 'ignore' }).unref();
    await new Promise((r) => setTimeout(r, 5000));
  }
}
