export interface ScriptExecutor {
  execute(script: string, timeoutMs?: number): Promise<unknown>;
  isPhotoshopRunning(): Promise<boolean>;
  launchPhotoshop(photoshopPath: string): Promise<void>;
}
