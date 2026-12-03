import { app, BrowserWindow, nativeImage, protocol } from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { ProjectOwner } from '../../src/main/project/project-owner';
import { registerSceneRuntime } from '../../src/main/scenes/register-runtime';
import { registerMedia } from '../../src/main/media/register-media';
import { SnapshotAssets } from '../../src/main/export/snapshot-assets';
import { captureVoiceScene } from '../../src/main/export/capture-voice-scene';
import { RenderWork } from '../../src/main/source/render-work';
import { failure } from '../../src/shared/result';
import type { Result } from '../../src/shared/result';
import { voiceRecording } from '../fixtures/voice-recording';

app.commandLine.appendSwitch('site-per-process');
app.on('window-all-closed', () => undefined);
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'prezi-scene',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
  {
    scheme: 'prezi-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

async function run() {
  const { PREZI_CAPTURE_DIRECTORY: directory } = process.env;
  if (!directory) throw new Error('Missing capture directory');
  const duration = process.env.PREZI_TEST_FRAME_CAPTURE_LONG === '1' ? 90000 : 1000;
  const owner = new ProjectOwner();
  const assets = new SnapshotAssets();
  const editor = new BrowserWindow({ show: false });
  const { signal } = new AbortController();
  try {
    registerSceneRuntime(editor);
    registerMedia(editor, owner, undefined, (snapshotId, id) => assets.path(snapshotId, id));
    await editor.loadURL('data:text/html,Editor');
    const slide = owner.snapshot().project.slides[0];
    if (!slide) throw new Error('Missing slide');
    const steps = [
      { id: crypto.randomUUID(), name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
      { id: crypto.randomUUID(), name: 'Middle', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
      { id: crypto.randomUUID(), name: 'Closing', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    ];
    const code = `import React from 'react';
import {AbsoluteFill,useCurrentFrame} from 'remotion';
import {useStep} from 'prezi';
export default function Scene(){
const frame=useCurrentFrame();
const middle=useStep(${JSON.stringify(steps[1]?.id)});
const end=useStep(${JSON.stringify(steps[2]?.id)});
const step=end!==null?2:middle!==null?1:0;
return React.createElement(AbsoluteFill,{style:{background:'#182a28',color:'white',fontSize:90,padding:100}},
React.createElement('div',null,'Frame '+frame+' / Step '+(step+1)),
React.createElement('div',{style:{position:'absolute',left:40,top:240,width:40,height:40,background:['#000000','#777777','#ffffff'][step]}}),
...Array.from({length:12},(_,bit)=>React.createElement('div',{key:bit,style:{position:'absolute',left:40+bit*100,top:40,width:40,height:40,background:frame&(1<<bit)?'white':'black'}})));
}`;
    unwrap(
      owner.installScene({
        requestId: 'scene',
        expectedRevision: 0,
        label: 'Install scene',
        slideId: slide.id,
        definition: {
          id: crypto.randomUUID(),
          name: 'Frame marker',
          source: { entry: 'Scene.tsx', files: { 'Scene.tsx': code } },
          code,
          fields: {},
          layers: [],
        },
        properties: {},
      }),
    );
    unwrap(
      owner.edit({
        requestId: 'steps',
        expectedRevision: 1,
        label: 'Set steps',
        operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
      }),
    );
    const recording = join(directory, 'voice.wav');
    await writeFile(recording, voiceRecording(duration));
    const imported = unwrap(await owner.importTake(recording, 2));
    const take = imported.project.takes?.[0];
    if (!take) throw new Error('Missing take');
    unwrap(
      await owner.installTranscript(
        take.id,
        3,
        steps.map(({ name }, position) => ({
          position,
          text: name,
          startMs: Math.floor((duration * position) / 3),
          endMs: Math.floor((duration * (position + 1)) / 3),
        })),
        signal,
      ),
    );
    const phraseId = crypto.randomUUID();
    unwrap(
      owner.approveVoiceTrack(
        slide.id,
        4,
        [
          {
            id: phraseId,
            takeId: take.id,
            firstWord: 0,
            lastWord: 2,
            startMs: 0,
            endMs: duration,
          },
        ],
        steps.slice(1).map(({ id }, index) => ({
          stepId: id,
          phraseId,
          wordPosition: index + 1,
          needsCheck: false,
        })),
      ),
    );
    const count = (duration * 30) / 1000;
    const result = unwrap(
      await captureVoiceScene(
        owner,
        new RenderWork(),
        assets,
        {
          slideId: slide.id,
          expectedRevision: 5,
          editorPid: editor.webContents.mainFrame.osProcessId,
        },
        signal,
        async (frame, bytes) => {
          const marker = Array.from({ length: 12 }, (_, bit) => {
            const offset = (60 * 1920 + 60 + bit * 100) * 4;
            return (bytes[offset] ?? 0) > 127 ? 2 ** bit : 0;
          }).reduce((sum, bit) => sum + bit, 0);
          if (bytes.length !== 1920 * 1080 * 4 || marker !== frame)
            return failure(
              'IO_ERROR',
              `Frame ${String(frame)} has marker ${String(marker)} and ${String(bytes.length)} bytes`,
            );
          const stepMarker = bytes[(260 * 1920 + 60) * 4];
          const expectedStep = [0, 119, 255][Math.floor((frame * 3) / count)];
          if (stepMarker !== expectedStep)
            return failure(
              'IO_ERROR',
              `Incorrect voice step at frame ${String(frame)}: expected ${String(expectedStep)}, got ${String(stepMarker)}`,
            );
          if (frame === 0) {
            await pause(100);
            unwrap(
              owner.edit({
                requestId: 'change',
                expectedRevision: 5,
                label: 'Change title',
                operations: [
                  {
                    type: 'updateSlide',
                    slideId: slide.id,
                    patch: { title: 'Changed during capture' },
                  },
                ],
              }),
            );
          }
          if ([0, Math.floor(count / 2), count - 1].includes(frame)) {
            await writeFile(
              join(directory, `frame-${String(frame)}.jpg`),
              nativeImage.createFromBitmap(bytes, { width: 1920, height: 1080 }).toJPEG(80),
            );
          }
          return { ok: true, value: undefined };
        },
      ),
    );
    await writeFile(join(directory, 'result.json'), JSON.stringify(result));
  } finally {
    editor.destroy();
    await assets.dispose();
    await owner.dispose();
  }
}

void app
  .whenReady()
  .then(run)
  .then(() => {
    app.exit(0);
  })
  .catch((error: unknown) => {
    process.stderr.write(String(error));
    app.exit(1);
  });
