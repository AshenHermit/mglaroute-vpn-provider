export type ScanStopReason = 'stopped' | 'timeout' | 'failed';

export class ScanAbortError extends Error {
  constructor(public readonly reason: ScanStopReason = 'stopped') {
    super(`Scan ${reason}`);
    this.name = 'ScanAbortError';
  }
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof ScanAbortError) return true;
  const name = (error as { name?: string })?.name;
  const code = (error as { code?: string })?.code;
  return name === 'AbortError' || name === 'CanceledError' || code === 'ABORT_ERR';
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const reason = (signal as AbortSignal & { reason?: unknown }).reason;
    throw new ScanAbortError(
      reason === 'timeout' || reason === 'failed' ? reason : 'stopped',
    );
  }
}
