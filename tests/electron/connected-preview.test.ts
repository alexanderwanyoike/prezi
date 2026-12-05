import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { openConnectedScene } from './connected-scene';

const imageSchema = z.object({ type: z.literal('image'), data: z.string() });

test('captures deterministic opening and later hold images over MCP', async () => {
  test.setTimeout(45000);
  const steps = [
    {
      id: crypto.randomUUID(),
      name: 'Opening',
      camera: { x: 0, y: 0, zoom: 1 },
      moveMs: 0,
      holdMs: 2000,
    },
    {
      id: crypto.randomUUID(),
      name: 'Filter',
      camera: { x: 700, y: 0, zoom: 1 },
      moveMs: 1000,
      holdMs: 4000,
    },
  ];
  const openingId = steps[0]?.id;
  const stepId = steps[1]?.id;
  if (!openingId || !stepId) throw new Error('Missing step');
  const source = `import {useStep} from 'prezi';
import {AbsoluteFill} from 'remotion';
export default function Scene(){
  const frame=useStep(${JSON.stringify(stepId)});
  const opening=useStep(${JSON.stringify(openingId)});
  const color=frame===null?(opening!==null&&opening>=60?'#21565a':'#14211e'):frame<60?'#7c3030':frame<120?'#307c30':'#30307c';
  return <AbsoluteFill id="preview-marker" style={{backgroundColor:color,color:'white',fontSize:72,padding:88}}>
    <span>{frame===null?'Opening '+String(opening):'Filter '+String(frame)}</span>
  </AbsoluteFill>;
}`;
  const { desktop, page, client, slideId, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    source,
    steps,
  );
  try {
    const before = await page.evaluate(() => window.prezi.snapshot());
    const capture = async (timeMs: number, targetStepId = stepId) => {
      const requestId = `preview:${crypto.randomUUID()}`;
      expect(
        (
          await client.callTool({
            name: 'capture_preview',
            arguments: {
              requestId,
              expectedRevision: revision,
              slideId,
              stepId: targetStepId,
              timeMs,
            },
          })
        ).structuredContent,
      ).toMatchObject({ result: { ok: true } });
      await expect
        .poll(
          async () =>
            (
              await client.callTool({
                name: 'read_job',
                arguments: { jobId: requestId },
              })
            ).structuredContent,
          { timeout: 12000 },
        )
        .toMatchObject({ result: { ok: true, value: { state: 'complete' } } });
      const reply = await client.callTool({
        name: 'read_preview',
        arguments: { jobId: requestId },
      });
      return imageSchema.parse(reply.content[0]).data;
    };
    const openingStart = await capture(0, openingId);
    const openingEnd = await capture(2000, openingId);
    const middle = await capture(2000);
    const start = await capture(0);
    const end = await capture(4000);
    const repeat = await capture(2000);
    expect(repeat).toBe(middle);
    const files = [
      { name: 'opening-start.jpg', data: openingStart, expected: [20, 33, 30] },
      { name: 'opening-hold-end.jpg', data: openingEnd, expected: [33, 86, 90] },
      { name: 'step-start.jpg', data: start, expected: [124, 48, 48] },
      { name: 'step-middle.jpg', data: middle, expected: [48, 124, 48] },
      { name: 'step-end.jpg', data: end, expected: [48, 48, 124] },
    ];
    await Promise.all(
      files.map(async ({ name, data, expected }) => {
        await writeFile(test.info().outputPath(name), Buffer.from(data, 'base64'));
        const rgb = await desktop.evaluate(({ nativeImage }, input) => {
          const image = nativeImage.createFromBuffer(Buffer.from(input, 'base64'));
          const pixels = image.toBitmap();
          const { width, height } = image.getSize();
          const offset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
          return [pixels[offset + 2], pixels[offset + 1], pixels[offset]];
        }, data);
        rgb.forEach((channel, index) => {
          expect(Math.abs((channel ?? -1) - (expected[index] ?? 0))).toBeLessThan(6);
        });
      }),
    );
    expect(await page.evaluate(() => window.prezi.snapshot())).toEqual(before);
    const invalid = async (args: { stepId: string; timeMs: number; expectedRevision: number }) =>
      (
        await client.callTool({
          name: 'capture_preview',
          arguments: {
            requestId: `preview:${crypto.randomUUID()}`,
            slideId,
            ...args,
          },
        })
      ).structuredContent;
    expect(
      await invalid({ stepId: crypto.randomUUID(), timeMs: 0, expectedRevision: revision }),
    ).toMatchObject({ result: { ok: false } });
    expect(
      await invalid({ stepId: openingId, timeMs: 2001, expectedRevision: revision }),
    ).toMatchObject({
      result: { ok: false },
    });
    expect(await invalid({ stepId, timeMs: 4001, expectedRevision: revision })).toMatchObject({
      result: { ok: false },
    });
    expect(await invalid({ stepId, timeMs: 0, expectedRevision: revision - 1 })).toMatchObject({
      result: { ok: false, error: { code: 'CONFLICT' } },
    });
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    const stage = page.getByRole('region', { name: 'Presentation stage' });
    await expect(stage).toHaveAttribute('data-busy', 'false');
    await page.keyboard.press('Space');
    const marker = stage.frameLocator('iframe').locator('#preview-marker');
    await expect(marker).toHaveCSS('background-color', 'rgb(48, 124, 48)');
    await page.screenshot({ path: test.info().outputPath('connected-preview-live.png') });
    await page.keyboard.press('Escape');
  } finally {
    await close();
  }
});
