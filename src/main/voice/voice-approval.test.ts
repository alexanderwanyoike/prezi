import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { ProjectOwner } from '../project/project-owner';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { VoiceProposalJobs } from './voice-proposal-jobs';

test('only approved proposal phrases enter shared history and archive', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-approval-'));
  const work = new MediaWork(new RenderWork());
  const owner = new ProjectOwner(work);
  const reopened = new ProjectOwner();
  const jobs = new VoiceProposalJobs(owner, work);
  try {
    const slide = owner.snapshot().project.slides[0];
    if (!slide) throw new Error('Missing slide');
    const source = 'export default function Scene(){return null;}';
    expect(
      owner.installScene({
        requestId: 'scene',
        expectedRevision: 0,
        label: 'Scene',
        slideId: slide.id,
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
    const steps = [
      { id: crypto.randomUUID(), name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    ];
    expect(
      owner.edit({
        requestId: 'stage',
        expectedRevision: 1,
        label: 'Steps',
        operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
      }).ok,
    ).toBe(true);
    const path = join(directory, 'take.wav');
    await writeFile(path, voiceRecording());
    expect((await owner.importTake(path, 2)).ok).toBe(true);
    const take = owner.snapshot().project.takes?.[0];
    if (!take) throw new Error('Missing take');
    expect(
      (
        await owner.installTranscript(
          take.id,
          3,
          [
            { position: 0, text: 'Hello', startMs: 200, endMs: 400 },
            { position: 1, text: 'again', startMs: 500, endMs: 700 },
          ],
          new AbortController().signal,
        )
      ).ok,
    ).toBe(true);
    const first = [
      {
        id: crypto.randomUUID(),
        takeId: take.id,
        firstWord: 0,
        lastWord: 0,
        startMs: 100,
        endMs: 450,
      },
    ];
    const propose = async (requestId: string, phrases: typeof first) => {
      const expectedRevision = owner.snapshot().revision;
      expect(jobs.submit({ requestId, expectedRevision, slideId: slide.id, phrases }).ok).toBe(
        true,
      );
      await vi.waitFor(() => {
        expect(jobs.read(requestId)).toMatchObject({ ok: true, value: { state: 'complete' } });
      });
      return expectedRevision;
    };
    const before = await propose('proposal:first', first);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toBeUndefined();
    expect(jobs.approve('proposal:first', before)).toMatchObject({
      ok: true,
      value: { revision: before + 1 },
    });
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(first);
    const second = first.map((phrase) => ({
      ...phrase,
      firstWord: 1,
      lastWord: 1,
      startMs: 450,
      endMs: 800,
    }));
    const next = await propose('proposal:second', second);
    expect(jobs.approve('proposal:second', next).ok).toBe(true);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
    expect(owner.undo(next + 1).ok).toBe(true);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(first);
    expect(owner.redo(next + 2).ok).toBe(true);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
    const revision = owner.snapshot().revision;
    const edit = (operation: unknown) =>
      owner.edit({
        requestId: crypto.randomUUID(),
        expectedRevision: revision,
        label: 'External edit',
        operations: [operation],
      });
    expect(edit({ type: 'setStageSteps', slideId: slide.id, steps: null }).ok).toBe(false);
    expect(edit({ type: 'deleteSlide', slideId: slide.id }).ok).toBe(false);
    expect(edit({ type: 'setVoiceTrack', slideId: slide.id, phrases: first }).ok).toBe(false);
    expect(
      edit({ type: 'updateSlide', slideId: slide.id, patch: { stage: { steps, phrases: first } } })
        .ok,
    ).toBe(false);
    expect(edit({ type: 'duplicateSlide', slideId: slide.id, newId: crypto.randomUUID() }).ok).toBe(
      false,
    );
    expect(owner.snapshot().revision).toBe(revision);
    const stale = await propose('proposal:stale', first);
    expect(
      owner.edit({
        requestId: 'rename',
        expectedRevision: stale,
        label: 'Rename',
        operations: [{ type: 'renameProject', name: 'Changed' }],
      }).ok,
    ).toBe(true);
    expect(jobs.approve('proposal:stale', stale)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
    const saved = join(directory, 'saved.prezi');
    const moved = join(directory, 'moved.prezi');
    expect((await owner.save(saved)).ok).toBe(true);
    await rename(saved, moved);
    expect((await reopened.open(moved, 0)).ok).toBe(true);
    expect(reopened.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
  } finally {
    await jobs.dispose();
    await owner.dispose();
    await reopened.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
