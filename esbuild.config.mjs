import { optimizerBundle, optimizerNotices } from './scripts/optimizer-bundle.mjs';
import { build, context } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { writeBundle } from './scripts/bundle-css.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const watch = process.argv.includes('--watch');

const options = {
  banner: { js: optimizerNotices() },
  define: { RECRAFT_OPTIMIZER: JSON.stringify(await optimizerBundle()) },
  absWorkingDir: root,
  entryPoints: ['src/main.ts'],
  bundle: true,
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  platform: 'browser',
  format: 'cjs',
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  external: ['obsidian', '@codemirror/state', '@codemirror/view'],
  outfile: 'main.js',
};

writeBundle();

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('[esbuild] Watching for changes...');
} else {
  await build(options);
}
