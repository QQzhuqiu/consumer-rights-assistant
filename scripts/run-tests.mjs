#!/usr/bin/env node

// Node 24 strips the type-only TypeScript used by the pure state helpers.
// Resolve the same @/ alias as tsconfig without adding a testing framework.
import { existsSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

function existingModule(basePath) {
  const candidates = extname(basePath)
    ? [basePath]
    : [basePath, `${basePath}.ts`, `${basePath}.js`, join(basePath, 'index.ts')];
  return candidates.find((candidate) => existsSync(candidate));
}

if (process.env.PZ_NODE_TEST_HOOKS === '1') {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      let modulePath;
      if (specifier.startsWith('@/')) {
        modulePath = existingModule(join(projectRoot, 'src', specifier.slice(2)));
      } else if (
        specifier.startsWith('.') &&
        context.parentURL?.startsWith('file:') &&
        context.parentURL.endsWith('.ts')
      ) {
        modulePath = existingModule(
          fileURLToPath(new URL(specifier, context.parentURL)),
        );
      }
      const resolved = nextResolve(
        modulePath === undefined ? specifier : pathToFileURL(modulePath).href,
        context,
      );
      return resolved.url.endsWith('.ts')
        ? { ...resolved, format: 'module-typescript' }
        : resolved;
    },
  });
} else {
  const requestedFiles = process.argv.slice(2);
  const testFiles = requestedFiles.length > 0
    ? requestedFiles.map((name) => isAbsolute(name) ? name : resolve(projectRoot, name))
    : readdirSync(join(projectRoot, 'tests'))
      .filter((name) => /\.test\.(?:ts|mjs|js)$/.test(name))
      .sort()
      .map((name) => join(projectRoot, 'tests', name));

  if (testFiles.length === 0) {
    console.error('No tests found in tests/*.test.ts.');
    process.exitCode = 1;
  } else {
    const result = spawnSync(
      process.execPath,
      ['--import', import.meta.url, '--test', ...testFiles],
      {
        cwd: projectRoot,
        env: { ...process.env, PZ_NODE_TEST_HOOKS: '1' },
        stdio: 'inherit',
      },
    );
    if (result.error) console.error(result.error.message);
    process.exitCode = result.status ?? 1;
  }
}
