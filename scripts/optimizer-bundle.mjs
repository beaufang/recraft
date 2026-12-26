import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

// Only the dedicated desktop worker decompresses and instantiates the optimizer.
export async function optimizerBundle() {
  const wasm = readFileSync(new URL(import.meta.resolve('@open-spaced-repetition/binding-wasm32-wasip1/wasm')));
  const compressed = gzipSync(wasm);
  // RFC 1952 OS byte. Use "unknown" so the worker is identical on every build host.
  compressed[9] = 255;
  const worker = await build({
    absWorkingDir: root,
    entryPoints: ['src/obsidian/optimizer-worker.ts'], bundle: true, platform: 'browser',
    minify: true, write: false, target: 'es2022',
    define: { RECRAFT_WASM: JSON.stringify(compressed.toString('base64')) },
  });
  return worker.outputFiles[0].text;
}

export function optimizerNotices() {
  const packages = ['preact', 'ts-fsrs', '@open-spaced-repetition/binding-wasm32-wasip1', '@emnapi/core', '@emnapi/runtime',
    '@emnapi/wasi-threads', '@tybys/wasm-util'];
  const notices = packages.map(id => id + '\n' + readFileSync(new URL('../node_modules/' + id + '/LICENSE', import.meta.url), 'utf8'));
  return '/*! @napi-rs/wasm-runtime (MIT)\n' + [...new Set(notices)].join('\n') + '\n*/';
}
