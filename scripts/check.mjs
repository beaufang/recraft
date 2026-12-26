import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

function run(command, args, label) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    timeout: 180000,
    env,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${label} failed: ${result.error?.message || `exit code ${result.status}`}`);
  }
}

try {
  for (const tool of ['typescript/bin/tsc', 'vitest/vitest.mjs']) {
    if (!existsSync(resolve(root, 'node_modules', tool))) {
      throw new Error('Dependencies not installed. Run npm ci or npm install first.');
    }
  }
  run(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '--noEmit'], 'TypeScript typecheck');
  run(process.execPath, ['scripts/lint.mjs', '--summary'], 'ESLint & Stylelint');
  run(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run'], 'Vitest unit tests');
  console.log(`[check] All checks passed on Node ${process.version}.`);
} catch (error) {
  console.error(`[check] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
