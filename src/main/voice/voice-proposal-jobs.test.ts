import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { ProjectOwner } from '../project/project-owner';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { VoiceProposalJobs } from './voice-proposal-jobs';

test('proposes adjustable phrases from two takes without editing the saved project', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-proposal-'));
  const owner = new ProjectOwner();
  const jobs = new VoiceProposalJobs(owner, new MediaWork(new RenderWork()));
  try {
    const slideId = owner.snapshot().project.slides[0]?.id;
    if (!slideId) throw new Error('Missing slide');
    const source = 'export default function Scene(){return null;}';
    expect(
      owner.installScene({
        requestId: 'scene',
        expectedRevision: 0,
        label: 'Scene',
        slideId,
        definition: {
          id: crypto.randomUUID(),
          name: 'Scene',
          source: { entry: 'Scene.tsx', files: { 'Scene.tsx': source } },
          code: source,
          fields: {},
          layers: [],
        },
        properties: {},
      }).ok,
    ).toBe(true);
    expect(
      owner.edit({
        requestId: 'stage',
        expectedRevision: 1,
        label: 'Stage',
        operations: [
          {
            type: 'setStageSteps',
            slideId,
            steps: [
              {
                id: crypto.randomUUID(),
                name: 'Opening',
                camera: { x: 0, y: 0, zoom: 1 },
                moveMs: 0,
              },
            ],
          },
        ],
      }).ok,
    ).toBe(true);
    const importTake = async (name: string) => {
      const path = join(directory, name);
      await writeFile(path, voiceRecording());
      expect((await owner.importTake(path, owner.snapshot().revision)).ok).toBe(true);
      const take = owner.snapshot().project.takes?.at(-1);
      if (!take) throw new Error('Missing take');
      expect(
        (
          await owner.installTranscript(
            take.id,
            owner.snapshot().revision,
            [
              { position: 0, text: 'Hello', startMs: 200, endMs: 400 },
              { position: 1, text: 'again', startMs: 500, endMs: 750 },
            ],
            new AbortController().signal,
          )
        ).ok,
      ).toBe(true);
      return take.id;
    };
    const first = await importTake('First.wav');
    const second = await importTake('Second.wav');
    const before = owner.snapshot();
    const phrases = [
      {
        id: crypto.randomUUID(),
        takeId: first,
        firstWord: 0,
        lastWord: 0,
        startMs: 100,
        endMs: 450,
      },
      {
        id: crypto.randomUUID(),
        takeId: second,
        firstWord: 1,
        lastWord: 1,
        startMs: 450,
        endMs: 850,
      },
    ];
    const request = {
      requestId: 'proposal:first',
      expectedRevision: before.revision,
      slideId,
      phrases,
    };
    expect(jobs.submit(request)).toMatchObject({ ok: true });
    await vi.waitFor(() => {
      expect(jobs.read(request.requestId)).toMatchObject({
        ok: true,
        value: { state: 'complete', durationMs: 750, phrases },
      });
    });
    expect(jobs.submit(request)).toEqual(jobs.read(request.requestId));
    expect(owner.snapshot()).toEqual(before);
    const audio = jobs.audioPath(request.requestId);
    if (!audio) throw new Error('Missing proposal audio');
    expect(await access(audio)).toBeUndefined();
    const adjusted = {
      ...request,
      requestId: 'proposal:adjusted',
      phrases: phrases.map((phrase) => ({ ...phrase, startMs: phrase.startMs + 10 })),
    };
    expect(jobs.submit(adjusted).ok).toBe(true);
    await vi.waitFor(() => {
      expect(jobs.read(adjusted.requestId)).toMatchObject({
        ok: true,
        value: { state: 'complete', durationMs: 730 },
      });
    });
    expect(owner.snapshot()).toEqual(before);
    expect(
      jobs.submit({
        ...request,
        requestId: 'proposal:invalid',
        phrases: [{ ...phrases[0], firstWord: 10, lastWord: 10 }],
      }),
    ).toMatchObject({ ok: false });
    expect(
      jobs.submit({
        ...request,
        requestId: 'proposal:oversized',
        phrases: Array.from({ length: 101 }, (_, index) => ({
          ...phrases[index % 2],
          id: crypto.randomUUID(),
        })),
      }),
    ).toMatchObject({ ok: false });
    expect(jobs.submit({ ...request, requestId: 'proposal:third' }).ok).toBe(true);
    expect(jobs.submit({ ...request, requestId: 'proposal:fourth' }).ok).toBe(true);
    expect(jobs.submit({ ...request, requestId: 'proposal:excess' })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(jobs.cancel('proposal:third')).toMatchObject({
      ok: true,
      value: { state: 'cancelled' },
    });
    expect(jobs.cancel('proposal:fourth')).toMatchObject({
      ok: true,
      value: { state: 'cancelled' },
    });
    const savePath = join(directory, 'project.prezi');
    expect((await owner.save(savePath)).ok).toBe(true);
    expect(owner.snapshot().project).toEqual(before.project);
    expect(
      owner.edit({
        requestId: 'rename',
        expectedRevision: before.revision,
        label: 'Rename',
        operations: [{ type: 'renameProject', name: 'Edited' }],
      }).ok,
    ).toBe(true);
    expect(jobs.read(adjusted.requestId)).toMatchObject({ ok: true, value: { state: 'stale' } });
    expect(jobs.audioPath(adjusted.requestId)).toBeUndefined();
    await vi.waitFor(async () => {
      await expect(access(audio)).rejects.toThrow();
    });
    const closing = {
      ...request,
      requestId: 'proposal:closing',
      expectedRevision: owner.snapshot().revision,
    };
    expect(jobs.submit(closing).ok).toBe(true);
    await vi.waitFor(() => {
      expect(jobs.read(closing.requestId)).toMatchObject({
        ok: true,
        value: { state: 'complete' },
      });
    });
    const closingAudio = jobs.audioPath(closing.requestId);
    if (!closingAudio) throw new Error('Missing proposal audio');
    await jobs.dispose();
    await expect(access(closingAudio)).rejects.toThrow();
    expect(jobs.read(closing.requestId)).toMatchObject({ ok: false });
  } finally {
    await jobs.dispose();
    await owner.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
