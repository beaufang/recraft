import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { it, expect } from 'vitest';
import { checkFSRS6Parameters, FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6';
import { optimizerBundle } from '../scripts/optimizer-bundle.mjs';

it('trains the production offline WASM worker and evaluates both parameter sets', async () => {
  // Only the message bridge is simulated. Build and run the same browser code as the plugin.
  const bridge = `
    import { parentPort } from 'node:worker_threads';
    globalThis.self = globalThis;
    self.postMessage = value => parentPort.postMessage(value);
    parentPort.on('message', data => self.onmessage({ data }));
  `;
  const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(bridge + await optimizerBundle())));
  try {
    let seed = 47;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const sequences = Array.from({ length: 200 }, () =>
      [0, 1, 3, 8, 17, 30, 54, 88].map((day, i, days) => ({
        day, grade: random() < .24 ? 1 : random() < .25 ? 2 : random() < .81 ? 3 : 4,
        delta: day - (days[i - 1] ?? 0),
      })));
    const done = once(worker, 'message', { signal: AbortSignal.timeout(15000) });
    worker.postMessage({ shortTerm: true, steps: 1, weights: [...FSRS6_DEFAULT_WEIGHTS], data: { sequences, cutoff: 54 } });
    const [result] = await done;
    expect(result.weights).toHaveLength(21);
    expect(checkFSRS6Parameters(result.weights, 1, true)).toHaveLength(21);
    expect(Number.isFinite(result.baseline)).toBe(true);
    expect(Number.isFinite(result.candidate)).toBe(true);
  } finally {
    await worker.terminate();
  }
});
