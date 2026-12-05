import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { z } from 'zod';
import { MediaWork } from './media-work';
import { runMediaTool } from './run-media-tool';
import { RenderWork } from '../source/render-work';

const linux = process.platform === 'linux';

test.skipIf(!linux)('uses one serial queue and applies Linux media process limits', async () => {
  const queue = new RenderWork();
  const media = new MediaWork(queue);
  const controller = new AbortController();
  const order: string[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => {
    release = done;
  });
  const scene = queue.run(async () => {
    order.push('scene');
    await held;
    order.push('scene complete');
    return { ok: true, value: undefined };
  }, controller.signal);
  const script = `const fs=require('node:fs'); const group=fs.readFileSync('/proc/self/cgroup','utf8').trim().split('::')[1];
const read=(name)=>fs.readFileSync('/sys/fs/cgroup'+group+'/'+name,'utf8').trim();
console.log([read('memory.max'),read('memory.swap.max'),read('cpu.max')].join('|'));
setTimeout(()=>{},250);`;
  const queued = media.run((tool) => {
    order.push('media');
    return tool({ command: process.execPath, args: ['-e', script], timeoutMs: 5000 });
  }, controller.signal);
  await vi.waitFor(() => {
    expect(order).toEqual(['scene']);
  });
  release();
  await scene;
  const result = await queued;
  expect(result).toMatchObject({ ok: true, value: { stdout: '1073741824|0|200000 100000\n' } });
  expect(order).toEqual(['scene', 'scene complete', 'media']);
});

test.skipIf(!linux)('cancels a media program and the child process it started', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-cancel-media-'));
  const marker = join(directory, 'children.json');
  const controller = new AbortController();
  const script = `const fs=require('node:fs'); const {spawn}=require('node:child_process');
const worker=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
fs.writeFileSync(process.argv[1],JSON.stringify({pid:process.pid,childPid:worker.pid}));setInterval(()=>{},1000);`;
  const run = runMediaTool(
    { command: process.execPath, args: ['-e', script, marker], timeoutMs: 8000 },
    controller.signal,
  );
  try {
    const pids = await vi.waitFor(
      async () =>
        z
          .object({ pid: z.number(), childPid: z.number() })
          .parse(JSON.parse(await readFile(marker, 'utf8')) as unknown),
      { timeout: 4000 },
    );
    controller.abort();
    expect(await run).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    await vi.waitFor(
      async () => {
        const active = await Promise.all(
          [pids.pid, pids.childPid].map(async (pid) => {
            const status = await readFile(`/proc/${String(pid)}/stat`, 'utf8').catch(() => '');
            return status !== '' && !status.includes(') Z ');
          }),
        );
        expect(active).toEqual([false, false]);
      },
      { timeout: 4000 },
    );
  } finally {
    controller.abort();
    await run;
    await rm(directory, { recursive: true, force: true });
  }
});

test.skipIf(!linux)(
  'passes a filename with special characters as one literal argument',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'prezi-literal-media-'));
    const path = join(directory, ['voice $', '{PREZI_LITERAL_NAME}; (take & 1).txt'].join(''));
    try {
      await writeFile(path, 'literal file');
      const result = await runMediaTool(
        {
          command: process.execPath,
          args: [
            '-e',
            "console.log(require('node:fs').readFileSync(process.argv[1],'utf8'))",
            path,
          ],
          timeoutMs: 3000,
        },
        new AbortController().signal,
      );
      expect(result).toMatchObject({ ok: true, value: { stdout: 'literal file\n' } });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test.skipIf(!linux)(
  'reports missing tools, time limits, failed programs and bounded output',
  async () => {
    const { signal } = new AbortController();
    const execute = (script: string, timeoutMs = 5000) =>
      runMediaTool({ command: process.execPath, args: ['-e', script], timeoutMs }, signal);
    expect(
      await runMediaTool(
        { command: 'prezi-missing-media-program', args: [], timeoutMs: 1000 },
        signal,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await execute('process.exit(2)')).toMatchObject({
      ok: false,
      error: { code: 'MEDIA_TOOL_FAILED' },
    });
    const timed = await execute('setInterval(()=>{},1000)', 250);
    if (timed.ok) throw new Error('The time limit did not stop the tool');
    expect(timed.error.code).toBe('MEDIA_TIMEOUT');
    expect(timed.error.message).toContain('time limit');
    const excessive = await execute('process.stdout.write(Buffer.alloc(1100000))');
    if (excessive.ok) throw new Error('The output limit did not stop the tool');
    expect(excessive.error.code).toBe('MEDIA_OUTPUT_LIMIT');
    expect(excessive.error.message).toContain('output exceeded');
  },
);

test.skipIf(!linux)('stops memory pressure inside a deliberately small media scope', async () => {
  const result = await runMediaTool(
    {
      command: process.execPath,
      args: [
        '-e',
        'const bytes=Buffer.alloc(96*1024*1024,1); console.log(bytes[0]);setTimeout(()=>{},100)',
      ],
      timeoutMs: 4000,
      memoryMb: 64,
    },
    new AbortController().signal,
  );
  if (result.ok) throw new Error('The memory limit did not stop the tool');
  expect(result.error.code).toBe('MEDIA_MEMORY_LIMIT');
  expect(result.error.message).toContain('memory limit');
});

test.skipIf(!linux || process.env.PREZI_TEST_FFMPEG !== '1')(
  'measures a real short ffmpeg job on the workstation',
  async () => {
    const result = await runMediaTool(
      {
        command: 'ffmpeg',
        args: [
          '-nostdin',
          '-v',
          'error',
          '-re',
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=48000:cl=mono',
          '-t',
          '1',
          '-f',
          'null',
          '-',
        ],
        timeoutMs: 5000,
      },
      new AbortController().signal,
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.peakBytes).toBeGreaterThan(0);
    expect(result.value.peakBytes).toBeLessThan(1024 * 1024 * 1024);
    process.stdout.write(
      `FFmpeg peak: ${String(result.value.peakBytes)} bytes, elapsed ${String(result.value.elapsedMs)} ms\n`,
    );
  },
);

test.skipIf(!linux)(
  'retains a media job when its measured peak reaches the limit without exhaustion',
  async () => {
    const unit = await import('./media-unit');
    const sample = vi
      .spyOn(unit, 'mediaMemory')
      .mockResolvedValue({ peakBytes: 64 * 1024 * 1024, limitHit: false });
    try {
      expect(
        await runMediaTool(
          {
            command: process.execPath,
            args: ['-e', 'setTimeout(()=>{},500)'],
            timeoutMs: 5000,
            memoryMb: 64,
          },
          new AbortController().signal,
        ),
      ).toMatchObject({ ok: true });
      expect(sample).toHaveBeenCalled();
    } finally {
      sample.mockRestore();
    }
  },
);

test('allows an encoder to flush beyond the input watchdog after EOF', async () => {
  const { signal } = new AbortController();
  const result = await runMediaTool(
    {
      command: process.execPath,
      args: [
        '-e',
        "process.stdin.resume();process.stdin.on('end',()=>setTimeout(()=>console.log('flushed'),31000))",
      ],
      timeoutMs: 40000,
      input: (write) => write(Buffer.from('frame')),
    },
    signal,
  );
  expect(result).toMatchObject({ ok: true, value: { stdout: 'flushed\n' } });
}, 45000);
