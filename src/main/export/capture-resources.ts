import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export interface CaptureResources {
  peakBytes: number | null;
  memoryLimitBytes: number | null;
}
export async function captureResources(pid: number): Promise<Result<CaptureResources>> {
  if (process.platform !== 'linux')
    return { ok: true, value: { peakBytes: null, memoryLimitBytes: null } };
  try {
    const group = (await readFile(`/proc/${String(pid)}/cgroup`, 'utf8')).trim().split('::')[1];
    if (!group) return failure('IO_ERROR', 'The export scene resource boundary is missing.');
    const path = join('/sys/fs/cgroup', group);
    const [peak, limit, events] = await Promise.all(
      ['memory.peak', 'memory.max', 'memory.events'].map((name) =>
        readFile(join(path, name), 'utf8'),
      ),
    );
    const peakBytes = Number(peak);
    const memoryLimitBytes = Number(limit);
    if (
      !Number.isFinite(peakBytes) ||
      !Number.isFinite(memoryLimitBytes) ||
      peakBytes >= memoryLimitBytes ||
      /^(?:max|oom|oom_kill) [1-9]\d*$/m.test(events ?? '')
    )
      return failure('IO_ERROR', 'The export scene reached its memory limit.');
    return { ok: true, value: { peakBytes, memoryLimitBytes } };
  } catch {
    return failure('IO_ERROR', 'Could not measure the isolated export scene.');
  }
}
