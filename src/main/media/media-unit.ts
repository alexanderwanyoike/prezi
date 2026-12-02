import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export function mediaUnitArgs(unit: string, memoryMb: number, timeoutMs: number): string[] {
  return [
    '--user',
    '--quiet',
    '--wait',
    '--pipe',
    '--expand-environment=no',
    `--unit=${unit}`,
    `--property=MemoryMax=${String(memoryMb)}M`,
    '--property=MemorySwapMax=0',
    '--property=CPUQuota=200%',
    '--property=OOMPolicy=kill',
    '--property=TasksMax=128',
    '--property=KillMode=control-group',
    '--property=TimeoutStopSec=2s',
    `--property=RuntimeMaxSec=${String(Math.ceil(timeoutMs / 1000))}s`,
  ];
}

async function systemctl(args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execute('systemctl', ['--user', ...args], {
      timeout: 5000,
      maxBuffer: 16384,
      windowsHide: true,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function mediaUnitProperty(unit: string, property: string): Promise<string | null> {
  return systemctl(['show', unit, `--property=${property}`, '--value']);
}

export async function stopMediaUnit(unit: string): Promise<void> {
  await systemctl(['stop', unit]);
}

export async function releaseMediaUnit(unit: string): Promise<void> {
  await systemctl(['reset-failed', unit]);
}

export async function mediaMemory(group: string) {
  const directory = join('/sys/fs/cgroup', group);
  try {
    const [peak, events] = await Promise.all([
      readFile(join(directory, 'memory.peak'), 'utf8'),
      readFile(join(directory, 'memory.events'), 'utf8'),
    ]);
    return { peakBytes: Number(peak), limitHit: /^(?:max|oom|oom_kill) [1-9]\d*$/m.test(events) };
  } catch {
    return null;
  }
}
