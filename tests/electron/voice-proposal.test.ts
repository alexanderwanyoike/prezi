import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { z } from 'zod';
import { openConnectedScene } from './connected-scene';

const takeResult = z.object({
  result: z.object({
    ok: z.literal(true),
    value: z.object({
      revision: z.number(),
      project: z.object({ takes: z.array(z.object({ id: z.uuid() })) }),
    }),
  }),
});

test('makes and adjusts a voice proposal through real MCP without changing the project', async () => {
  test.skip(
    process.env.PREZI_TEST_WHISPER !== '1',
    'Requires the local verified Whisper installation',
  );
  test.setTimeout(60000);
  const { desktop, client, page, slideId, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    'export default function Scene(){return null;}',
    [{ id: crypto.randomUUID(), name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 }],
  );
  try {
    expect((await client.listTools()).tools.map(({ name }) => name)).toContain(
      'propose_voice_track',
    );
    const path = resolve('.scratch/stack-1/transcription/source/samples/jfk.wav');
    const addTake = async (expectedRevision: number) => {
      const imported = await client.callTool({
        name: 'import_take',
        arguments: { path, expectedRevision, requestId: crypto.randomUUID() },
      });
      const { value } = takeResult.parse(imported.structuredContent).result;
      const take = value.project.takes.at(-1);
      if (!take) throw new Error('Missing take');
      const jobId = `transcript:${crypto.randomUUID()}`;
      expect(
        (
          await client.callTool({
            name: 'transcribe_take',
            arguments: { requestId: jobId, expectedRevision: value.revision, takeId: take.id },
          })
        ).structuredContent,
      ).toMatchObject({ result: { ok: true } });
      await expect
        .poll(
          async () =>
            (await client.callTool({ name: 'read_job', arguments: { jobId } })).structuredContent,
          { timeout: 15000 },
        )
        .toMatchObject({ result: { ok: true, value: { state: 'complete' } } });
      return { takeId: take.id, revision: value.revision + 1 };
    };
    const first = await addTake(revision);
    const second = await addTake(first.revision);
    const before = await page.evaluate(() => window.prezi.snapshot());
    const phrases = [
      {
        id: crypto.randomUUID(),
        takeId: first.takeId,
        firstWord: 0,
        lastWord: 2,
        startMs: 250,
        endMs: 1000,
      },
      {
        id: crypto.randomUUID(),
        takeId: second.takeId,
        firstWord: 3,
        lastWord: 4,
        startMs: 900,
        endMs: 3550,
      },
    ];
    const propose = async (
      requestId: string,
      cuts: typeof phrases,
      expectedRevision = second.revision,
    ) => {
      expect(
        (
          await client.callTool({
            name: 'propose_voice_track',
            arguments: { requestId, expectedRevision, slideId, phrases: cuts },
          })
        ).structuredContent,
      ).toMatchObject({ result: { ok: true } });
      await expect
        .poll(
          async () =>
            (await client.callTool({ name: 'read_job', arguments: { jobId: requestId } }))
              .structuredContent,
          { timeout: 15000 },
        )
        .toMatchObject({ result: { ok: true, value: { state: 'complete', phrases: cuts } } });
    };
    await propose('proposal:first', phrases);
    const adjusted = phrases.map((phrase) => ({ ...phrase, startMs: phrase.startMs + 20 }));
    await propose('proposal:adjusted', adjusted);
    expect(await page.evaluate(() => window.prezi.snapshot())).toEqual(before);
    expect((await client.listTools()).tools.map(({ name }) => name)).not.toContain(
      'approve_voice_track',
    );
    await desktop.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setAudioMuted(true);
    });
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click({ timeout: 3000 });
    await expect(page.getByRole('button', { name: 'Approve voice track' })).toBeEnabled();
    await page.getByRole('button', { name: 'Approve voice track' }).click();
    await expect
      .poll(() => page.evaluate(() => window.prezi.snapshot()))
      .toMatchObject({
        ok: true,
        value: {
          revision: second.revision + 1,
          project: { slides: [{ stage: { phrases: adjusted } }] },
        },
      });
    await propose('proposal:comparison', phrases, second.revision + 1);
    await page.getByRole('button', { name: 'Play current', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause current', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause proposal', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play current', exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('voice-comparison.png') });
    await page.getByRole('button', { name: 'Reject proposal', exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => window.prezi.snapshot()))
      .toMatchObject({
        ok: true,
        value: {
          revision: second.revision + 1,
          project: { slides: [{ stage: { phrases: adjusted } }] },
        },
      });
  } finally {
    await close();
  }
});
