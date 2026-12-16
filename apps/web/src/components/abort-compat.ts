export function combineAbortSignals(signals: AbortSignal[]) {
  const controller = new AbortController();
  const listeners: Array<() => void> = [];
  const cleanup = () => { while (listeners.length) listeners.pop()?.(); };
  for (const signal of signals) {
    if (signal.aborted) { controller.abort(signal.reason); cleanup(); break; }
    const abort = () => { controller.abort(signal.reason); cleanup(); };
    signal.addEventListener('abort', abort, { once: true });
    listeners.push(() => signal.removeEventListener('abort', abort));
  }
  return { signal: controller.signal, cleanup };
}

export function createTimedAbortSignal(parentSignal: AbortSignal | undefined, timeoutMs: number) {
  const timeout = new AbortController();
  const combined = combineAbortSignals(parentSignal ? [parentSignal, timeout.signal] : [timeout.signal]);
  const timer = setTimeout(() => timeout.abort(new DOMException('请求超时', 'TimeoutError')), timeoutMs);
  return { signal: combined.signal, cleanup: () => { clearTimeout(timer); combined.cleanup(); } };
}
