import type { ElectronApplication } from '@playwright/test';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function checkSceneMemory(desktop: ElectronApplication): Promise<void> {
  if (process.platform !== 'linux') return;
  const pid = await desktop.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.webContents.mainFrame.framesInSubtree.find((frame) =>
        frame.url.startsWith('prezi-scene:'),
      )?.osProcessId,
  );
  if (!pid) throw new Error('Missing isolated renderer');
  const group = (await readFile(`/proc/${String(pid)}/cgroup`, 'utf8')).trim().split('::')[1];
  if (!group) throw new Error('Missing scene memory group');
  const path = join('/sys/fs/cgroup', group);
  const read = async (name: string) => (await readFile(join(path, name), 'utf8')).trim();
  expect(await read('memory.max')).toBe('536870912');
  expect(await read('memory.swap.max')).toBe('0');
  expect(await read('cpu.max')).toBe('100000 100000');
  const peak = Number(await read('memory.peak'));
  expect(peak).toBeLessThan(536870912);
  expect(await read('memory.events')).toContain('oom 0');
  process.stdout.write(`Scene memory peak: ${(peak / 1024 / 1024).toFixed(1)} MiB\n`);
}
