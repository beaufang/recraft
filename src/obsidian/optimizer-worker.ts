import { createInstance } from '@open-spaced-repetition/binding-wasm32-wasip1/workerd';
import type { FitRequest, FitResult } from '../core/training';

declare const RECRAFT_WASM: string;

async function fit({ data, shortTerm, steps, weights }: FitRequest): Promise<FitResult> {
  const bytes = Uint8Array.from(atob(RECRAFT_WASM), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const wasm = await WebAssembly.compile(await new Response(stream).arrayBuffer());
  const instance = await createInstance(wasm);
  const { FSRSBinding, FSRSBindingReview, FSRSBindingItem, computeParameters } = instance.exports;
  const train: InstanceType<typeof FSRSBindingItem>[] = [];
  const test: InstanceType<typeof FSRSBindingItem>[] = [];
  for (const sequence of data.sequences) {
    const history: InstanceType<typeof FSRSBindingReview>[] = [];
    for (const point of sequence) {
      history.push(new FSRSBindingReview(point.grade, point.delta));
      if (!point.delta) continue;
      const target = point.day < data.cutoff ? train : test;
      target.push(new FSRSBindingItem(history));
    }
  }
  const candidate = await computeParameters(train, {
    modelVersion: 'FSRS-6', enableShortTerm: shortTerm, numRelearningSteps: steps,
  });
  const loss = (params: number[]) => new FSRSBinding(params).evaluate(test).logLoss;
  return { weights: candidate, baseline: loss(weights), candidate: loss(candidate) };
}

// Every run owns its worker and WASM memory. The host terminates it on completion or cancellation.
self.onmessage = (event: MessageEvent<FitRequest>) => {
  void fit(event.data).then(result => self.postMessage(result), () => self.postMessage(null));
};
