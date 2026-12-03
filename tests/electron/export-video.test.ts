import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { openConnectedScene } from './connected-scene';
import { addTranscribedTake, waitForVoiceJob } from './voice-fixtures';
import { exportJobSchema } from '../../src/shared/export';

test('exports every numbered frame of an approved voice scene through real MCP', async () => {
  test.skip(
    process.env.PREZI_TEST_WHISPER !== '1',
    'Requires the local verified Whisper installation',
  );
  const long = process.env.PREZI_TEST_LONG_EXPORT === '1';
  test.setTimeout(long ? 600000 : 120000);
  const stepIds = Array.from({ length: 3 }, () => crypto.randomUUID());
  const steps = stepIds.map((id, index) => ({
    id,
    name: ['Opening', 'Middle', 'Closing'][index] ?? 'Step',
    camera: { x: index * 300, y: 0, zoom: 1 },
    moveMs: index ? 300 : 0,
  }));
  const source = `import {AbsoluteFill,useCurrentFrame} from 'remotion';
import {useStep} from 'prezi';
export default function Scene(){
 const frame=useCurrentFrame();
 const middle=useStep(${JSON.stringify(stepIds[1])});
 const closing=useStep(${JSON.stringify(stepIds[2])});
 const step=closing!==null?3:middle!==null?2:1;
 return <AbsoluteFill style={{background:'#182a28',color:'white',fontSize:90,padding:100}}>
 <div>Frame {frame} / Step {step}</div>
 {Array.from({length:12},(_,bit)=><div key={bit} style={{position:'absolute',left:40+bit*100,top:40,width:40,height:40,background:frame&(1<<bit)?'white':'black'}}/>)}
 </AbsoluteFill>;
}`;
  const { desktop, page, client, slideId, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    source,
    steps,
  );
  try {
    await desktop.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setAudioMuted(true);
    });
    const take = await addTranscribedTake(
      client,
      resolve('.scratch/stack-1/transcription/source/samples/jfk.wav'),
      revision,
    );
    const phrases = Array.from({ length: long ? 9 : 1 }, () => ({
      id: crypto.randomUUID(),
      takeId: take.takeId,
      firstWord: 0,
      lastWord: 20,
      startMs: 0,
      endMs: 10000,
    }));
    const proposalId = 'proposal:export';
    expect(
      (
        await client.callTool({
          name: 'propose_voice_track',
          arguments: { requestId: proposalId, expectedRevision: take.revision, slideId, phrases },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, proposalId, 30000);
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Approve voice track' })).toBeEnabled();
    await page.getByRole('button', { name: 'Approve voice track' }).click();
    let current = take.revision + 1;
    const links = [1, 2].map((index) => {
      const stepId = stepIds[index];
      const phrase = phrases[long ? index * 3 : 0];
      if (!stepId || !phrase) throw new Error('Missing linked word');
      return { stepId, phraseId: phrase.id, wordPosition: long ? 0 : index * 5 };
    });
    const path = test.info().outputPath('scene.mp4');
    const invalidId = 'export:bad-links';
    expect(
      (
        await client.callTool({
          name: 'export_scene',
          arguments: { requestId: invalidId, expectedRevision: current, slideId, path },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    const read = async (jobId: string) =>
      z
        .object({ result: z.object({ ok: z.literal(true), value: exportJobSchema }) })
        .parse(
          (await client.callTool({ name: 'read_job', arguments: { jobId } })).structuredContent,
        ).result.value;
    await expect.poll(async () => (await read(invalidId)).state).toBe('failed');
    expect(
      (
        await client.callTool({
          name: 'edit_project',
          arguments: {
            requestId: crypto.randomUUID(),
            expectedRevision: current,
            label: 'Link words',
            operations: [{ type: 'setStageLinks', slideId, links }],
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    current += 1;
    const request = { requestId: 'export:valid', expectedRevision: current, slideId, path };
    expect(
      (await client.callTool({ name: 'export_scene', arguments: request })).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    expect(
      (await client.callTool({ name: 'export_scene', arguments: request })).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect
      .poll(async () => (await read(request.requestId)).frames, { timeout: 40000 })
      .toBeGreaterThan(0);
    expect(
      (
        await client.callTool({
          name: 'edit_project',
          arguments: {
            requestId: crypto.randomUUID(),
            expectedRevision: current,
            label: 'Change title during export',
            operations: [
              { type: 'updateSlide', slideId, patch: { title: 'Edited during export' } },
            ],
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect
      .poll(async () => (await read(request.requestId)).state, { timeout: long ? 500000 : 60000 })
      .toBe('complete');
    const outcome = await read(request.requestId);
    expect(outcome).toMatchObject({ frames: long ? 2700 : 300, totalFrames: long ? 2700 : 300 });
    const mp4 = await readFile(path);
    expect(mp4.subarray(4, 8).toString()).toBe('ftyp');
    await writeFile(test.info().outputPath('export-result.json'), JSON.stringify(outcome));
  } finally {
    await close();
  }
});
