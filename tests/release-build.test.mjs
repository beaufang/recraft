import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bundleCss } from '../scripts/bundle-css.mjs';
import { optimizerBundle } from '../scripts/optimizer-bundle.mjs';

it('bundles styles identically for Windows and Unix checkouts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'recraft-styles-'));
  try {
    const css = '.card {\n  color: inherit;\n}\n';
    writeFileSync(join(dir, 'main.css'), css.replaceAll('\n', '\r\n'));
    expect(bundleCss(dir)).toBe(css);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it('omits the build host identity from the embedded gzip header', async () => {
  const encoded = (await optimizerBundle()).match(/H4sI[A-Za-z0-9+/=]{12}/)?.[0];
  expect(Buffer.from(encoded, 'base64')[9]).toBe(255);
});
