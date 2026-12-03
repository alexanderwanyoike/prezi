import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { z } from 'zod';

test('streams exact numbered HD frames from a fixed connected scene', async () => {
  const long = process.env.PREZI_TEST_FRAME_CAPTURE_LONG === '1';
  test.setTimeout(long ? 600000 : 60000);
  const directory = test.info().outputPath();
  await mkdir(directory, { recursive: true });
  const appPath = resolve('out/frame-capture-app');
  await mkdir(appPath, { recursive: true });
  await writeFile(
    resolve(appPath, 'package.json'),
    JSON.stringify({ main: '../main/frame-capture-harness.mjs', type: 'module' }),
  );
  await build({
    configFile: false,
    build: {
      ssr: 'tests/electron/frame-capture-harness.ts',
      outDir: 'out/main',
      emptyOutDir: false,
      rolldownOptions: {
        external: ['electron'],
        output: { entryFileNames: 'frame-capture-harness.mjs' },
      },
    },
  });
  await promisify(execFile)(
    resolve('node_modules/electron/dist/electron'),
    [
      appPath,
      '--no-error-dialogs',
      `--user-data-dir=${test.info().outputPath('profile')}`,
      '--force-device-scale-factor=1.5',
    ],
    { env: { ...process.env, PREZI_CAPTURE_DIRECTORY: directory }, timeout: long ? 590000 : 55000 },
  );
  const value: unknown = JSON.parse(await readFile(test.info().outputPath('result.json'), 'utf8'));
  const result = z
    .object({
      frames: z.number(),
      elapsedMs: z.number(),
      peakBytes: z.number().nullable(),
      memoryLimitBytes: z.number().nullable(),
    })
    .parse(value);
  expect(result.frames).toBe(long ? 2700 : 30);
  if (result.peakBytes !== null && result.memoryLimitBytes !== null)
    expect(result.peakBytes).toBeLessThan(result.memoryLimitBytes);
});
