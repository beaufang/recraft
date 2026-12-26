import { Platform } from 'obsidian';
import { validateFit, type FitRequest, type FitResult } from '../core/training';

declare const RECRAFT_OPTIMIZER: string;

export function runOptimizer(request: FitRequest, signal: AbortSignal): Promise<FitResult> {
  return new Promise((resolve, reject) => {
    if (Platform.isMobile || signal.aborted || !request.data.ready) throw new Error('Unavailable');
    const url = URL.createObjectURL(new Blob([RECRAFT_OPTIMIZER], { type: 'text/javascript' }));
    let worker: Worker;
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    function stop() {
      signal.removeEventListener('abort', cancel);
      worker.terminate();
    }
    function cancel() {
      stop();
      reject(new Error('Training interrupted'));
    }
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = cancel;
    worker.onmessageerror = cancel;
    worker.onmessage = (event: MessageEvent<FitResult | null>) => {
      stop();
      try {
        if (!event.data) throw new Error('Training failed');
        resolve(validateFit(event.data, request));
      } catch (error) {
        reject(error instanceof Error ? error : new Error('Invalid response'));
      }
    };
    try { worker.postMessage(request); } catch { cancel(); }
  });
}
