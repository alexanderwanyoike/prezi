import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { voiceTimelineSchema } from '../../src/shared/presentation/voice-timeline';
import { stageFps } from '../../src/shared/presentation/stage-clock';
import { openConnectedScene } from './connected-scene';
import { addTranscribedTake, waitForVoiceJob } from './voice-fixtures';
import { checkSceneMemory } from './scene-memory';

function longScene(images: string[], stepIds: string[]): string {
  return `import {useLayoutEffect,useRef} from 'react';
import {Camera,Depth,ProjectImage,useStep} from 'prezi';
import {AbsoluteFill,useCurrentFrame} from 'remotion';
export default function Scene(){
  const frame=useCurrentFrame();
  const step2=useStep(${JSON.stringify(stepIds[1])});
  const step3=useStep(${JSON.stringify(stepIds[2])});
  const step=step3!==null?3:step2!==null?2:1;
  const marker=useRef<HTMLDivElement>(null);
  const samples=useRef<{frame:number;time:number;audio:number}[]>([]);
  useLayoutEffect(()=>{
    const audio=document.querySelector('audio');
    if(audio && frame!==samples.current.at(-1)?.frame && samples.current.length<2700){
      samples.current.push({frame,time:performance.now(),audio:audio.currentTime});
    }
    if(frame>=2699 && marker.current) marker.current.dataset.metrics=JSON.stringify(samples.current);
  },[frame]);
  return <AbsoluteFill style={{background:'#14211e',color:'#edf2ec',fontSize:64}}>
    <Camera>
      <Depth factor={0.3}><div style={{position:'absolute',left:180,top:150,width:3600,height:760,borderTop:'4px solid #9bb9af',borderBottom:'4px solid #9bb9af'}}/></Depth>
      <section style={{position:'absolute',left:250,top:220,width:780,height:590,background:'#26483c',padding:46}}>
        Intake<ProjectImage id=${JSON.stringify(images[0])} alt="Title example" style={{width:680,height:360,objectFit:'contain'}}/>
      </section>
      <section style={{position:'absolute',left:1190,top:220,width:780,height:590,background:'#26483c',padding:46}}>
        Filter<ProjectImage id=${JSON.stringify(images[1])} alt="Workflow example" style={{width:680,height:360,objectFit:'contain'}}/>
      </section>
      <section style={{position:'absolute',left:2130,top:220,width:780,height:590,background:'#26483c',padding:46}}>
        Outlet<div style={{width:160,height:160,borderRadius:'50%',border:'12px solid #a6c8b5',marginTop:72,transform:'rotate('+String(frame*2)+'deg)'}}/>
      </section>
    </Camera>
    <div ref={marker} id="voice-probe" data-frame={frame} data-step={step} style={{position:'absolute',left:75,bottom:70,font:'36px monospace'}}>
      Step {step} / frame {frame}
    </div>
  </AbsoluteFill>;
}`;
}
const imageResult = z.object({
  result: z.object({
    ok: z.literal(true),
    value: z.object({
      revision: z.number(),
      project: z.object({ images: z.array(z.object({ id: z.uuid() })) }),
    }),
  }),
});
const sampleSchema = z.array(
  z.object({ frame: z.number().int(), time: z.number(), audio: z.number() }),
);

test('plays a 90 second linked scene at 29 fps or more within 100 ms audio skew', async () => {
  test.skip(process.env.PREZI_TEST_LONG_PLAYBACK !== '1', 'Runs a real 90 second local playback');
  test.setTimeout(180000);
  const steps = [
    { id: crypto.randomUUID(), name: 'Intake', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    { id: crypto.randomUUID(), name: 'Filter', camera: { x: 940, y: 0, zoom: 1 }, moveMs: 3000 },
    { id: crypto.randomUUID(), name: 'Outlet', camera: { x: 1880, y: 0, zoom: 1 }, moveMs: 3000 },
  ];
  const { desktop, page, client, slideId, candidate, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    'export default function Scene(){return null;}',
    steps,
  );
  try {
    let current = revision;
    const images = await ['recording-title.png', 'recording-workflow.png'].reduce<
      Promise<string[]>
    >(async (previous, file) => {
      const ids = await previous;
      const response = await client.callTool({
        name: 'import_image',
        arguments: {
          requestId: crypto.randomUUID(),
          expectedRevision: current,
          path: resolve('docs/screenshots', file),
        },
      });
      const { value } = imageResult.parse(response.structuredContent).result;
      current = value.revision;
      const image = value.project.images.at(-1);
      if (!image) throw new Error('Missing image');
      return [...ids, image.id];
    }, Promise.resolve([]));
    const source = longScene(
      images,
      steps.map(({ id }) => id),
    );
    const compilation = crypto.randomUUID();
    expect(
      (
        await client.callTool({
          name: 'compile_scene',
          arguments: {
            requestId: compilation,
            expectedRevision: current,
            slideId,
            label: 'Long voice scene',
            candidate: {
              ...candidate,
              source: { entry: 'Scene.tsx', files: { 'Scene.tsx': source } },
            },
            properties: {},
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, compilation);
    current += 1;
    const take = await addTranscribedTake(
      client,
      resolve('tests/fixtures/whisper/jfk.wav'),
      current,
    );
    current = take.revision;
    const phrases = Array.from({ length: 9 }, () => ({
      id: crypto.randomUUID(),
      takeId: take.takeId,
      firstWord: 0,
      lastWord: 20,
      startMs: 0,
      endMs: 10000,
    }));
    const requestId = 'proposal:long';
    expect(
      (
        await client.callTool({
          name: 'propose_voice_track',
          arguments: { requestId, expectedRevision: current, slideId, phrases },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, requestId, 30000);
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Approve voice track' })).toBeEnabled();
    await page.getByRole('button', { name: 'Approve voice track' }).click();
    current += 1;
    await expect
      .poll(() => page.evaluate(() => window.prezi.snapshot()))
      .toMatchObject({ ok: true, value: { revision: current } });
    const second = steps[1];
    const third = steps[2];
    const secondPhrase = phrases[3];
    const thirdPhrase = phrases[6];
    if (!second || !third || !secondPhrase || !thirdPhrase) throw new Error('Missing linked step');
    const links = [
      { stepId: second.id, phraseId: secondPhrase.id, wordPosition: 0 },
      { stepId: third.id, phraseId: thirdPhrase.id, wordPosition: 0 },
    ];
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
    const {
      result: { value: timeline },
    } = z
      .object({
        result: z.object({ ok: z.literal(true), value: voiceTimelineSchema }),
      })
      .parse(
        (
          await client.callTool({
            name: 'read_voice_timeline',
            arguments: { slideId, expectedRevision: current },
          })
        ).structuredContent,
      );
    expect(timeline).toMatchObject({
      durationMs: 90000,
      frameCount: 2700,
      problems: [],
      starts: [{ startMs: 0 }, { startMs: 30320 }, { startMs: 60320 }],
    });
    const maxRoundingMs = Math.max(
      ...timeline.starts.map(({ frame, startMs }) => Math.abs((frame * 1000) / stageFps - startMs)),
    );
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    const stage = page.getByRole('region', { name: 'Presentation stage' });
    await expect(stage).toHaveAttribute('data-busy', 'false');
    await page.getByRole('button', { name: 'Play voice', exact: true }).click();
    await expect(stage).toHaveAttribute('data-mode', 'voice');
    const marker = stage.frameLocator('iframe').locator('#voice-probe');
    const waitFrame = async (frame: number, timeout: number) =>
      expect
        .poll(async () => Number(await marker.getAttribute('data-frame')), { timeout })
        .toBeGreaterThanOrEqual(frame);
    await waitFrame(100, 12000);
    await page.screenshot({ path: test.info().outputPath('voice-long-intake.png') });
    await waitFrame(1020, 45000);
    await expect(stage).toHaveAttribute('data-step', second.id);
    await page.screenshot({ path: test.info().outputPath('voice-long-filter.png') });
    await waitFrame(1920, 45000);
    await expect(stage).toHaveAttribute('data-step', third.id);
    await page.screenshot({ path: test.info().outputPath('voice-long-outlet.png') });
    await waitFrame(2699, 45000);
    await expect(marker).toHaveAttribute('data-metrics', /.+/);
    const encoded = await marker.getAttribute('data-metrics');
    if (!encoded) throw new Error('Missing frame metrics');
    const raw: unknown = JSON.parse(encoded);
    const samples = sampleSchema.parse(raw);
    const first = samples[0];
    const last = samples.at(-1);
    if (!first || !last || last.time <= first.time) throw new Error('Missing timing samples');
    const offsets = samples.map(
      (sample) => Math.abs(sample.audio - sample.frame / stageFps) * 1000,
    );
    const gaps = samples
      .slice(1)
      .map((sample, index) => sample.time - (samples[index]?.time ?? sample.time));
    const metrics = {
      frames: samples.length,
      lastFrame: last.frame,
      fps: ((samples.length - 1) * 1000) / (last.time - first.time),
      maxOffsetMs: Math.max(...offsets),
      maxRoundingMs,
      maxStepSkewMs: Math.max(...offsets) + maxRoundingMs,
      maxGapMs: Math.max(...gaps),
      gapsOver100Ms: gaps.filter((gap) => gap > 100).length,
    };
    await writeFile(
      test.info().outputPath('voice-long-metrics.json'),
      JSON.stringify(metrics, null, 2),
    );
    process.stdout.write(`${JSON.stringify(metrics)}\n`);
    await checkSceneMemory(desktop);
    expect(metrics.lastFrame).toBe(2699);
    expect(metrics.fps).toBeGreaterThanOrEqual(29);
    expect(metrics.maxStepSkewMs).toBeLessThanOrEqual(100);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Present', exact: true })).toBeVisible();
  } finally {
    await close();
  }
});
