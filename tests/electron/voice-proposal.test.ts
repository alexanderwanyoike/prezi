import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { waitForVoiceJob } from './voice-fixtures';
import { fileCommand } from './file-command';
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
  test.setTimeout(120000);
  const openingId = crypto.randomUUID();
  const firstStep = crypto.randomUUID();
  const secondStep = crypto.randomUUID();
  const steps = [
    { id: openingId, name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    { id: firstStep, name: 'First', camera: { x: 300, y: 0, zoom: 1 }, moveMs: 200 },
    { id: secondStep, name: 'Second', camera: { x: 600, y: 0, zoom: 1 }, moveMs: 200 },
  ];
  const source = `import {useStep} from 'prezi';
import {AbsoluteFill,useCurrentFrame} from 'remotion';
export default function Scene(){
  const first=useStep(${JSON.stringify(firstStep)});
  const second=useStep(${JSON.stringify(secondStep)});
  const frame=useCurrentFrame();
  const text=second!==null?'Second':first!==null?'First':'Opening';
  const color=second!==null?'#30307c':first!==null?'#307c30':'#7c3030';
  return <AbsoluteFill style={{backgroundColor:color,color:'white',fontSize:72,padding:88}}>{text} / frame {frame}</AbsoluteFill>;
}`;
  const { desktop, client, page, slideId, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    source,
    steps,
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
    expect((await client.listTools()).tools.map(({ name }) => name)).toContain(
      'read_voice_timeline',
    );
    const approvedRevision = second.revision + 1;
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    const presentation = page.getByRole('region', { name: 'Presentation stage' });
    await expect(presentation).toHaveAttribute('data-busy', 'false');
    await expect(page.getByRole('button', { name: 'Play voice', exact: true })).toBeDisabled();
    await expect(page.getByText('First: No spoken word is linked.', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(presentation).toHaveAttribute('data-step', firstStep);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Present', exact: true })).toBeVisible();
    const timeline = (expectedRevision: number) =>
      client.callTool({ name: 'read_voice_timeline', arguments: { slideId, expectedRevision } });
    expect((await timeline(approvedRevision)).structuredContent).toMatchObject({
      result: {
        ok: true,
        value: { problems: [{ code: 'MISSING_LINK' }, { code: 'MISSING_LINK' }] },
      },
    });
    const badId = 'preview:missing-links';
    const preview = (requestId: string, expectedRevision: number, voiceTimeMs: number) =>
      client.callTool({
        name: 'capture_preview',
        arguments: { requestId, expectedRevision, slideId, voiceTimeMs },
      });
    expect((await preview(badId, approvedRevision, 500)).structuredContent).toMatchObject({
      result: { ok: true },
    });
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId: badId } }))
            .structuredContent,
      )
      .toMatchObject({
        result: { ok: true, value: { state: 'failed', error: { code: 'INVALID_INPUT' } } },
      });
    const [firstPhrase, secondPhrase] = adjusted;
    if (!firstPhrase || !secondPhrase) throw new Error('Missing phrase');
    const links = [
      { stepId: firstStep, phraseId: firstPhrase.id, wordPosition: 1 },
      { stepId: secondStep, phraseId: secondPhrase.id, wordPosition: 4 },
    ];
    const input = {
      requestId: 'link-steps',
      expectedRevision: approvedRevision,
      label: 'Link words',
      operations: [{ type: 'setStageLinks', slideId, links }],
    };
    const linked = await client.callTool({ name: 'edit_project', arguments: input });
    expect(linked.structuredContent).toMatchObject({
      result: { ok: true, value: { revision: approvedRevision + 1 } },
    });
    expect(
      (await client.callTool({ name: 'edit_project', arguments: input })).structuredContent,
    ).toEqual(linked.structuredContent);
    expect((await timeline(approvedRevision + 1)).structuredContent).toMatchObject({
      result: {
        ok: true,
        value: {
          problems: [],
          starts: [
            { stepId: openingId, startMs: 0 },
            { stepId: firstStep, startMs: 130 },
            { stepId: secondStep, startMs: 1560 },
          ],
        },
      },
    });
    const capture = async (
      voiceTimeMs: number,
      stepId: string,
      file: string,
      expected: number[],
    ) => {
      const jobId = `preview:${crypto.randomUUID()}`;
      expect(
        (await preview(jobId, approvedRevision + 1, voiceTimeMs)).structuredContent,
      ).toMatchObject({ result: { ok: true } });
      await expect
        .poll(
          async () =>
            (await client.callTool({ name: 'read_job', arguments: { jobId } })).structuredContent,
          { timeout: 12000 },
        )
        .toMatchObject({
          result: {
            ok: true,
            value: {
              state: 'complete',
              stepId,
              voiceTimeMs,
              frame: Math.floor((voiceTimeMs * 30) / 1000),
            },
          },
        });
      const response = await client.callTool({ name: 'read_preview', arguments: { jobId } });
      const image = z
        .object({ type: z.literal('image'), data: z.string() })
        .parse(response.content[0]);
      await writeFile(test.info().outputPath(file), Buffer.from(image.data, 'base64'));
      const rgb = await desktop.evaluate(({ nativeImage }, data) => {
        const decoded = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
        const pixel = decoded.toBitmap();
        const { width, height } = decoded.getSize();
        const offset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
        return [pixel[offset + 2], pixel[offset + 1], pixel[offset]];
      }, image.data);
      rgb.forEach((channel, index) => {
        expect(Math.abs((channel ?? -1) - (expected[index] ?? 0))).toBeLessThan(6);
      });
    };
    await capture(0, openingId, 'voice-opening.jpg', [124, 48, 48]);
    await capture(500, firstStep, 'voice-first.jpg', [48, 124, 48]);
    await capture(2000, secondStep, 'voice-second.jpg', [48, 48, 124]);
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    await expect(presentation).toHaveAttribute('data-busy', 'false');
    await page.getByRole('button', { name: 'Play voice', exact: true }).click();
    await expect(presentation).toHaveAttribute('data-mode', 'voice');
    const voiceFrame = presentation.frameLocator('iframe');
    await expect(voiceFrame.locator('audio')).toHaveCount(1);
    await expect(presentation).toHaveAttribute('data-step', firstStep);
    await expect(presentation).toHaveAttribute('data-step', secondStep);
    const audioPath = await voiceFrame.locator('audio').getAttribute('src');
    if (!audioPath) throw new Error('Missing voice audio');
    await page.screenshot({ path: test.info().outputPath('voice-playback.png') });
    await page.getByRole('button', { name: 'Live mode', exact: true }).click();
    await expect(presentation).toHaveAttribute('data-mode', 'live');
    await expect(presentation).toHaveAttribute('data-step', openingId);
    await expect(voiceFrame.locator('audio')).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(async (url) => (await fetch(url)).status, audioPath))
      .toBe(404);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Present', exact: true })).toBeVisible();
    expect((await client.listTools()).tools.map(({ name }) => name)).toContain('propose_retake');
    const retakeBase = approvedRevision + 1;
    const longer = {
      requestId: 'proposal:longer',
      expectedRevision: retakeBase,
      slideId,
      phraseId: firstPhrase.id,
      firstWord: 0,
      lastWord: 2,
      replacement: { takeId: second.takeId, firstWord: 0, lastWord: 4, startMs: 250, endMs: 3550 },
    };
    const retake = (request: typeof longer) =>
      client.callTool({ name: 'propose_retake', arguments: request });
    expect((await retake(longer)).structuredContent).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, longer.requestId);
    const longJob = await client.callTool({
      name: 'read_job',
      arguments: { jobId: longer.requestId },
    });
    expect(longJob.structuredContent).toMatchObject({
      result: {
        ok: true,
        value: {
          state: 'complete',
          links: [
            { stepId: firstStep, phraseId: firstPhrase.id, wordPosition: 1, needsCheck: false },
            { stepId: secondStep, phraseId: secondPhrase.id, wordPosition: 4, needsCheck: false },
          ],
          linkProblems: [],
        },
      },
    });
    expect((await retake(longer)).structuredContent).toEqual(longJob.structuredContent);
    await page.getByRole('button', { name: 'Play current', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause current', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Approve voice track' })).toBeEnabled();
    await page.screenshot({ path: test.info().outputPath('retake-longer.png') });
    await page.getByRole('button', { name: 'Approve voice track' }).click();
    await expect
      .poll(() => page.evaluate(() => window.prezi.snapshot()))
      .toMatchObject({ ok: true, value: { revision: retakeBase + 1 } });
    expect((await timeline(retakeBase + 1)).structuredContent).toMatchObject({
      result: {
        ok: true,
        value: { problems: [], starts: [{ startMs: 0 }, { startMs: 150 }, { startMs: 4130 }] },
      },
    });
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    await expect(presentation).toHaveAttribute('data-busy', 'false');
    await page.getByRole('button', { name: 'Play voice', exact: true }).click();
    await expect(presentation).toHaveAttribute('data-step', secondStep, { timeout: 10000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Present', exact: true })).toBeVisible();
    const shorter = {
      ...longer,
      requestId: 'proposal:shorter-rejected',
      expectedRevision: retakeBase + 1,
      lastWord: 4,
      replacement: { takeId: first.takeId, firstWord: 2, lastWord: 2, startMs: 650, endMs: 1000 },
    };
    expect((await retake(shorter)).structuredContent).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, shorter.requestId);
    await expect(page.getByText('Links to check', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Approve voice track' })).toBeEnabled();
    await page.screenshot({ path: test.info().outputPath('retake-shorter-flagged.png') });
    await page.getByRole('button', { name: 'Reject proposal' }).click();
    expect((await timeline(retakeBase + 1)).structuredContent).toMatchObject({
      result: {
        ok: true,
        value: { problems: [], starts: [{ startMs: 0 }, { startMs: 150 }, { startMs: 4130 }] },
      },
    });
    const approvedShort = { ...shorter, requestId: 'proposal:shorter-approved' };
    expect((await retake(approvedShort)).structuredContent).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, approvedShort.requestId);
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Approve voice track' })).toBeEnabled();
    await page.getByRole('button', { name: 'Approve voice track' }).click();
    await expect
      .poll(() => page.evaluate(() => window.prezi.snapshot()))
      .toMatchObject({ ok: true, value: { revision: retakeBase + 2 } });
    expect((await timeline(retakeBase + 2)).structuredContent).toMatchObject({
      result: {
        ok: true,
        value: {
          problems: [{ stepId: firstStep }],
          starts: [{ startMs: 0 }, { stepId: secondStep, startMs: 1180 }],
        },
      },
    });
    expect(
      (
        await client.callTool({
          name: 'undo',
          arguments: { requestId: 'undo-retake', expectedRevision: retakeBase + 2 },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    expect((await timeline(retakeBase + 3)).structuredContent).toMatchObject({
      result: {
        ok: true,
        value: { problems: [], starts: [{ startMs: 0 }, { startMs: 150 }, { startMs: 4130 }] },
      },
    });
    expect(
      (
        await client.callTool({
          name: 'redo',
          arguments: { requestId: 'redo-retake', expectedRevision: retakeBase + 3 },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    const stale = {
      ...longer,
      requestId: 'proposal:stale-retake',
      expectedRevision: retakeBase + 4,
      firstWord: 2,
      lastWord: 2,
    };
    expect((await retake(stale)).structuredContent).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, stale.requestId);
    expect(
      (
        await client.callTool({
          name: 'edit_project',
          arguments: {
            requestId: 'rename-retake',
            expectedRevision: retakeBase + 4,
            label: 'Rename',
            operations: [{ type: 'renameProject', name: 'Retake test' }],
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    expect(
      (await client.callTool({ name: 'read_job', arguments: { jobId: stale.requestId } }))
        .structuredContent,
    ).toMatchObject({ result: { ok: true, value: { state: 'stale' } } });
    await expect(page.getByText('Out of date', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve voice track' })).toBeDisabled();
    const archive = test.info().outputPath('retake.prezi');
    const moved = test.info().outputPath('retake-moved.prezi');
    await desktop.evaluate(
      ({ dialog }, paths) => {
        Object.assign(dialog, {
          showSaveDialog: () => Promise.resolve({ canceled: false, filePath: paths.archive }),
          showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [paths.moved] }),
        });
      },
      { archive, moved },
    );
    await fileCommand(page, 'save');
    await expect(page.getByText('Saved on this computer', { exact: true })).toBeVisible();
    await rename(archive, moved);
    await fileCommand(page, 'newProject');
    await fileCommand(page, 'open');
    await expect
      .poll(() => page.evaluate(() => window.prezi.snapshot()))
      .toMatchObject({ ok: true, value: { project: { slides: [{ id: slideId }] } } });
    const restored = await page.evaluate(() => window.prezi.snapshot());
    if (!restored.ok) throw new Error(restored.error.message);
    expect((await timeline(restored.value.revision)).structuredContent).toMatchObject({
      result: {
        ok: true,
        value: {
          problems: [{ stepId: firstStep }],
          starts: [{ startMs: 0 }, { stepId: secondStep, startMs: 1180 }],
        },
      },
    });
  } finally {
    await close();
  }
});
