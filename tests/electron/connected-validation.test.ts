import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { openConnectedScene } from './connected-scene';

const jobSchema = z.object({
  result: z.object({
    ok: z.literal(true),
    value: z.object({
      state: z.string(),
      error: z.object({ message: z.string() }).optional(),
    }),
  }),
});

test('rejects scenes that fail during opening or later step holds and keeps the working source', async () => {
  test.setTimeout(45000);
  const steps = [
    {
      id: crypto.randomUUID(),
      name: 'Opening',
      camera: { x: 0, y: 0, zoom: 1 },
      moveMs: 0,
      holdMs: 5000,
    },
    {
      id: crypto.randomUUID(),
      name: 'Filter',
      camera: { x: 700, y: 0, zoom: 1 },
      moveMs: 1000,
      holdMs: 4000,
    },
  ];
  const { page, client, slideId, candidate, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    'export default function Scene(){return <div>Working scene</div>;}',
    steps,
  );
  try {
    const before = await page.evaluate(() => window.prezi.snapshot());
    const compile = async (source: string) => {
      const jobId = crypto.randomUUID();
      expect(
        (
          await client.callTool({
            name: 'compile_scene',
            arguments: {
              requestId: jobId,
              expectedRevision: revision,
              slideId,
              label: 'Validate connected scene',
              candidate: {
                ...candidate,
                source: { entry: 'Scene.tsx', files: { 'Scene.tsx': source } },
              },
              properties: {},
            },
          })
        ).structuredContent,
      ).toMatchObject({ result: { ok: true } });
      const read = async () =>
        jobSchema.parse(
          (
            await client.callTool({
              name: 'read_job',
              arguments: { jobId },
            })
          ).structuredContent,
        ).result.value;
      await expect
        .poll(async () => ['complete', 'failed'].includes((await read()).state), { timeout: 15000 })
        .toBe(true);
      return read();
    };
    const opening = `import {useStep} from 'prezi';
export default function Scene(){
  const frame=useStep(${JSON.stringify(steps[0]?.id)});
  if(frame===150)throw new Error('Opening hold failed');
  return <div>Scene</div>;
}`;
    const rejectedOpening = await compile(opening);
    expect(rejectedOpening.state).toBe('failed');
    expect(rejectedOpening.error?.message).toContain('Opening');
    expect(rejectedOpening.error?.message).toContain('5000 ms');
    expect(await page.evaluate(() => window.prezi.snapshot())).toEqual(before);

    const broken = `import {useStep} from 'prezi';
export default function Scene(){
  const frame=useStep(${JSON.stringify(steps[1]?.id)});
  if(frame===60)throw new Error('Middle frame failed');
  return <div>Scene</div>;
}`;
    const rejected = await compile(broken);
    expect(rejected.state).toBe('failed');
    expect(rejected.error?.message).toContain('Filter');
    expect(rejected.error?.message).toContain('2000 ms');
    const after = await page.evaluate(() => window.prezi.snapshot());
    expect(after).toEqual(before);
    const good = await compile(
      broken.replace("if(frame===60)throw new Error('Middle frame failed');", ''),
    );
    expect(good.state).toBe('complete');
  } finally {
    await close();
  }
});
