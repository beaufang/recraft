import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STYLES_DIR = fileURLToPath(new URL('../styles/', import.meta.url));
export const STYLES_OUT = fileURLToPath(new URL('../styles.css', import.meta.url));

export function bundleCss(dir = STYLES_DIR) {
  const parts = readdirSync(dir).filter(name => name.endsWith('.css')).sort();
  if (!parts.length) {
    throw new Error(`No CSS files found in ${dir}`);
  }
  return parts.map(name => readFileSync(join(dir, name), 'utf8').replaceAll('\r\n', '\n')).join('\n');
}

export function writeBundle(dir = STYLES_DIR, out = STYLES_OUT) {
  const css = bundleCss(dir);
  writeFileSync(out, css);
  return css;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const css = writeBundle();
  console.log(`[css] styles.css <- styles/*.css (${css.length} bytes)`);
}
