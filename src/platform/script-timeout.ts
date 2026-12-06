export const DEFAULT_SCRIPT_TIMEOUT_MS = 30_000;
export const GENERATIVE_SCRIPT_TIMEOUT_MS = 120_000;
export const BATCH_SCRIPT_TIMEOUT_MS = 600_000;
export const MAX_SCRIPT_TIMEOUT_MS = 600_000;
export const QUEUE_WAIT_ALLOWANCE_MS = 30_000;

export function resolveScriptTimeoutMs(requestedMs?: number): number {
  if (typeof requestedMs === 'number' && Number.isFinite(requestedMs) && requestedMs > 0) {
    return Math.min(MAX_SCRIPT_TIMEOUT_MS, Math.max(1000, Math.round(requestedMs)));
  }
  const envRaw = process.env.PHOTOSHOP_SCRIPT_TIMEOUT?.trim();
  if (envRaw) {
    const parsed = Number.parseInt(envRaw, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(MAX_SCRIPT_TIMEOUT_MS, Math.max(1000, parsed));
    }
  }
  return DEFAULT_SCRIPT_TIMEOUT_MS;
}

export function isScriptTimeoutError(message: string): boolean {
  return /script execution timeout|script timed out|waiting in the execution queue|appleevent timed out|ETIMEDOUT/i.test(
    message
  );
}
