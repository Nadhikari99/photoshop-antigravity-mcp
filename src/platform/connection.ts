import { platform } from 'node:os';
import { Logger } from '../utils/logger.js';
import { readPhotoshopDetectCache, writePhotoshopDetectCache } from './detect-cache.js';
import { MacOSDetector, MacOSExecutor } from './macos-bridge.js';
import type { ScriptExecutor } from './script-executor.js';
import { WindowsDetector } from './windows-detector.js';
import { WindowsExecutor } from './windows-executor.js';

export interface PhotoshopInfo {
  version: string;
  path: string;
  isRunning: boolean;
  appName?: string;
}

function noLaunchRequested(): boolean {
  const value = process.env.PHOTOSHOP_MCP_NO_LAUNCH?.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

export class PhotoshopConnection {
  private readonly logger = new Logger('PhotoshopConnection');
  private executor: ScriptExecutor | null = null;
  private macosExecutor?: MacOSExecutor;
  private photoshopInfo: PhotoshopInfo | null = null;

  private getExecutor(): ScriptExecutor {
    if (this.executor) return this.executor;
    const osPlatform = platform();
    if (osPlatform === 'win32') {
      this.executor = new WindowsExecutor();
    } else if (osPlatform === 'darwin') {
      this.macosExecutor = new MacOSExecutor();
      this.executor = this.macosExecutor;
    } else {
      throw new Error(`Unsupported platform: ${osPlatform}`);
    }
    return this.executor;
  }

  private async detect(): Promise<PhotoshopInfo> {
    const osPlatform = platform();
    if (osPlatform === 'win32') {
      return new WindowsDetector().detect();
    }
    if (osPlatform === 'darwin') {
      return new MacOSDetector().detect();
    }
    throw new Error(`Unsupported platform: ${osPlatform}`);
  }

  hydrateFromCache(): boolean {
    if (this.photoshopInfo) return true;
    const cached = readPhotoshopDetectCache();
    if (!cached) return false;
    this.photoshopInfo = {
      version: cached.version,
      path: cached.path,
      isRunning: false,
      ...(cached.appName ? { appName: cached.appName } : {}),
    };
    return true;
  }

  async resolvePhotoshopInfo(): Promise<PhotoshopInfo | null> {
    if (this.photoshopInfo) return this.photoshopInfo;

    const cached = readPhotoshopDetectCache();
    if (cached) {
      this.photoshopInfo = {
        version: cached.version,
        path: cached.path,
        isRunning: false,
        ...(cached.appName ? { appName: cached.appName } : {}),
      };
      return this.photoshopInfo;
    }

    this.photoshopInfo = await this.detect();
    writePhotoshopDetectCache({
      version: this.photoshopInfo.version,
      path: this.photoshopInfo.path,
      appName: this.photoshopInfo.appName,
    });
    return this.photoshopInfo;
  }

  async ping(): Promise<boolean> {
    try {
      const info = await this.resolvePhotoshopInfo();
      return info !== null;
    } catch (error) {
      this.logger.error('Ping detection failed:', error);
      return false;
    }
  }

  async getVersion(): Promise<string> {
    const info = await this.resolvePhotoshopInfo();
    return info?.version || 'Unknown';
  }

  getPhotoshopInfo(): PhotoshopInfo | null {
    return this.photoshopInfo;
  }

  async executeScript(
    script: string,
    timeoutMs?: number,
    options?: { launch?: boolean }
  ): Promise<unknown> {
    await this.resolvePhotoshopInfo();
    if (!this.photoshopInfo) {
      throw new Error('Photoshop not found on this system');
    }

    const executor = this.getExecutor();
    if (this.macosExecutor) {
      this.macosExecutor.setAppPath(this.photoshopInfo.path);
    }

    const isRunning = await executor.isPhotoshopRunning();
    if (!isRunning) {
      if (options?.launch === false || noLaunchRequested()) {
        throw new Error('Photoshop is not running');
      }
      this.logger.info('Photoshop not running, launching...');
      await executor.launchPhotoshop(this.photoshopInfo.path);
    }

    return executor.execute(script, timeoutMs);
  }
}
