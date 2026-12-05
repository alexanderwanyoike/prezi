import { access, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { ProjectOwner } from '../project/project-owner';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { VoicePresentationAudio } from './voice-presentation-audio';
import { VoiceReviewAudio } from './voice-review-audio';
import { VoiceProposalJobs } from './voice-proposal-jobs';

test('only approved proposal phrases enter shared history and archive', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-approval-'));
  const work = new MediaWork(new RenderWork());
  const owner = new ProjectOwner(work);
  const reopened = new ProjectOwner();
  const jobs = new VoiceProposalJobs(owner, work);
  const review = new VoiceReviewAudio(owner, jobs, work);
  const playback = new VoicePresentationAudio(owner, work);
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
      { id: crypto.randomUUID(), name: 'Next', camera: { x: 200, y: 0, zoom: 1 }, moveMs: 100 },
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
    expect((await review.listen({ proposalId: 'proposal:first', version: 'current' })).ok).toBe(
      false,
    );
    expect(
      review.approve({
        proposalId: 'proposal:first',
        auditionId: crypto.randomUUID(),
        expectedRevision: before,
      }).ok,
    ).toBe(false);
    const audition = await review.listen({ proposalId: 'proposal:first', version: 'proposed' });
    if (!audition.ok) throw new Error(audition.error.message);
    expect(review.path(audition.value.id)).toBeDefined();
    const audioReference = vi.spyOn(jobs, 'audioPath').mockReturnValueOnce(path);
    expect(review.path(audition.value.id)).toBeUndefined();
    audioReference.mockRestore();
    expect(
      review.approve({
        proposalId: 'proposal:first',
        auditionId: audition.value.id,
        expectedRevision: before,
      }),
    ).toMatchObject({
      ok: true,
      value: { revision: before + 1 },
    });
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(first);
    const step = steps[1];
    const firstApprovedPhrase = first[0];
    if (!step || !firstApprovedPhrase) throw new Error('Missing link identity');
    const link = { stepId: step.id, phraseId: firstApprovedPhrase.id, wordPosition: 0 };
    const linkEdit = {
      requestId: 'link',
      expectedRevision: before + 1,
      label: 'Link step',
      operations: [{ type: 'setStageLinks', slideId: slide.id, links: [link] }],
    };
    const linked = owner.edit(linkEdit);
    expect(linked).toMatchObject({ ok: true, value: { revision: before + 2 } });
    expect(owner.edit(linkEdit)).toEqual(linked);
    expect(owner.snapshot().project.slides[0]?.stage?.links).toEqual([
      { ...link, needsCheck: false },
    ]);
    const voice = await playback.prepare({ slideId: slide.id, expectedRevision: before + 2 });
    if (!voice.ok) throw new Error(voice.error.message);
    expect(voice.value.timeline.starts[1]).toMatchObject({ stepId: step.id, startMs: 100 });
    const voiceFile = playback.path(voice.value.id);
    if (!voiceFile) throw new Error('Missing joined voice');
    await playback.release(voice.value.id);
    await expect(access(voiceFile)).rejects.toThrow();
    const valid = join(directory, 'valid.prezi');
    const validMoved = join(directory, 'valid-moved.prezi');
    expect((await owner.save(valid)).ok).toBe(true);
    await rename(valid, validMoved);
    expect((await reopened.open(validMoved, 0)).ok).toBe(true);
    const reopenedPlayback = new VoicePresentationAudio(reopened, work);
    try {
      const restored = await reopenedPlayback.prepare({
        slideId: slide.id,
        expectedRevision: reopened.snapshot().revision,
      });
      expect(restored).toMatchObject({ ok: true, value: { timeline: { durationMs: 350 } } });
      const missing = reopened.mediaPath(take.id);
      if (!missing) throw new Error('Missing take file');
      await rm(missing);
      expect(
        await reopenedPlayback.prepare({
          slideId: slide.id,
          expectedRevision: reopened.snapshot().revision,
        }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    } finally {
      await reopenedPlayback.dispose();
    }
    const second = first.map((phrase) => ({
      ...phrase,
      firstWord: 1,
      lastWord: 1,
      startMs: 450,
      endMs: 800,
    }));
    const next = await propose('proposal:second', second);
    const current = await review.listen({ proposalId: 'proposal:second', version: 'current' });
    if (!current.ok) throw new Error(current.error.message);
    expect(
      review.approve({
        proposalId: 'proposal:second',
        auditionId: current.value.id,
        expectedRevision: next,
      }).ok,
    ).toBe(false);
    const proposed = await review.listen({ proposalId: 'proposal:second', version: 'proposed' });
    if (!proposed.ok) throw new Error(proposed.error.message);
    expect(review.path(current.value.id)).toBeUndefined();
    expect(
      review.approve({
        proposalId: 'proposal:second',
        auditionId: proposed.value.id,
        expectedRevision: next,
      }).ok,
    ).toBe(true);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
    expect(owner.snapshot().project.slides[0]?.stage?.links).toEqual([
      { ...link, needsCheck: true },
    ]);
    expect(await playback.prepare({ slideId: slide.id, expectedRevision: next + 1 })).toMatchObject(
      { ok: false, error: { code: 'INVALID_INPUT' } },
    );
    expect(owner.undo(next + 1).ok).toBe(true);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(first);
    expect(owner.snapshot().project.slides[0]?.stage?.links).toEqual([
      { ...link, needsCheck: false },
    ]);
    expect(owner.redo(next + 2).ok).toBe(true);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
    const { revision } = owner.snapshot();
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
    expect(
      edit({
        type: 'addSlide',
        index: 1,
        slide: { ...slide, id: crypto.randomUUID(), stage: { steps, phrases: first } },
      }).ok,
    ).toBe(false);
    expect(owner.snapshot().revision).toBe(revision);
    expect(edit({ type: 'setStageSteps', slideId: slide.id, steps }).ok).toBe(true);
    expect(owner.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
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
    expect((await reopened.open(moved, reopened.snapshot().revision)).ok).toBe(true);
    expect(reopened.snapshot().project.slides[0]?.stage?.phrases).toEqual(second);
    expect(reopened.snapshot().project.slides[0]?.stage?.links).toEqual([
      { ...link, needsCheck: true },
    ]);
    const newId = crypto.randomUUID();
    expect(
      reopened.editFromDesktop({
        requestId: 'owner-copy',
        expectedRevision: reopened.snapshot().revision,
        label: 'Duplicate slide',
        operations: [{ type: 'duplicateSlide', slideId: slide.id, newId }],
      }),
    ).toMatchObject({ ok: true });
    expect(
      reopened.editFromDesktop({
        requestId: 'owner-delete',
        expectedRevision: reopened.snapshot().revision,
        label: 'Delete slide',
        operations: [{ type: 'deleteSlide', slideId: slide.id }],
      }),
    ).toMatchObject({ ok: true });
    expect(reopened.snapshot().project.slides.map(({ id }) => id)).toEqual([newId]);
  } finally {
    await playback.dispose();
    await review.dispose();
    await jobs.dispose();
    await owner.dispose();
    await reopened.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
