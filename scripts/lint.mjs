import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(resolve(root, name), 'utf8');
const json = name => JSON.parse(read(name));

function validateMetadata() {
  const manifest = json('manifest.json');
  const versions = json('versions.json');
  const pkg = json('package.json');
  const errors = [];
  const semver = value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);

  if (!semver(manifest.version) || pkg.version !== manifest.version) {
    errors.push('manifest.json and package.json must declare the same semver version.');
  }
  if (existsSync(resolve(root, 'package-lock.json'))) {
    const lock = json('package-lock.json');
    if (lock.version !== manifest.version || lock.packages?.['']?.version !== manifest.version) {
      errors.push('package-lock.json version must match manifest.json.');
    }
  }
  if (!semver(manifest.minAppVersion) || versions[manifest.version] !== manifest.minAppVersion) {
    errors.push(`versions.json must map ${manifest.version} to manifest.minAppVersion (${manifest.minAppVersion}).`);
  }
  if (/obsidian/i.test(manifest.id) || /obsidian/i.test(manifest.name)) {
    errors.push('manifest.json id and name must not contain "obsidian".');
  }
  if (manifest.isDesktopOnly !== false) {
    errors.push('manifest.json must declare isDesktopOnly: false.');
  }
  return errors;
}

const errors = validateMetadata();

if (!read('node_modules/obsidian/obsidian.d.ts').includes('@since')) {
  throw new Error('Obsidian API @since annotations are missing. Run npm ci.');
}

const { ESLint } = await import('eslint');
const { default: stylelint } = await import('stylelint');

const eslint = new ESLint({ cwd: root });
const results = await eslint.lintFiles(['src/**/*.ts', 'src/**/*.tsx', 'manifest.json', 'package.json']);
const css = await stylelint.lint({ files: 'styles/**/*.css', cwd: root, formatter: 'string' });

const summary = process.argv.includes('--summary');
const report = summary ? ESLint.getErrorResults(results) : results;
if (report.length) {
  const output = (await eslint.loadFormatter('stylish')).format(report);
  if (output) console.log(output);
}
if (css.report && (!summary || css.errored)) {
  console.log(css.report);
}

const failures = results.reduce((sum, file) => sum + file.errorCount, 0);
const notices = results.reduce((sum, file) => sum + file.warningCount, 0);
const cssWarnings = css.results.reduce(
  (sum, file) => sum + file.warnings.filter(item => item.severity === 'warning').length,
  0,
);
const sourceCount = results.filter(file => /\.tsx?$/.test(file.filePath)).length;

console.log(
  `[lint] ${sourceCount} TS/TSX, ${results.length - sourceCount} JSON, ${css.results.length} CSS. `
  + `Errors: ${failures + errors.length}, Warnings: ESLint ${notices}, Stylelint ${cssWarnings}.`,
);

for (const message of errors) {
  console.error(`[lint] Error: ${message}`);
}

if (failures || css.errored || errors.length) {
  process.exitCode = 1;
}
