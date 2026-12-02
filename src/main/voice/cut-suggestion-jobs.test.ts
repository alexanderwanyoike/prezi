import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { ProjectOwner } from '../project/project-owner';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { CutSuggestionJobs } from './cut-suggestion-jobs';

test('requires a transcript, suggests cuts without an edit and supports safe retries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-cut-jobs-'));
  const owner = new ProjectOwner();
  const jobs = new CutSuggestionJobs(owner, new MediaWork(new RenderWork()));
  try {
    const path = join(directory, 'silence.wav');
    await writeFile(path, voiceRecording());
    expect((await owner.importTake(path, 0)).ok).toBe(true);
    const takeId = owner.snapshot().project.takes?.[0]?.id;
    if (!takeId) throw new Error('Missing take');
    const request = {
      requestId: 'cuts:first',
      expectedRevision: 1,
      takeId,
      firstWord: 0,
      lastWord: 0,
    };
    expect(jobs.submit(request)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      (
        await owner.installTranscript(
          takeId,
          1,
          [{ position: 0, text: 'Word', startMs: 300, endMs: 500 }],
          new AbortController().signal,
        )
      ).ok,
    ).toBe(true);
    const next = { ...request, expectedRevision: 2 };
    expect(jobs.submit({ ...next, lastWord: 1 })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
    expect(jobs.submit(next)).toMatchObject({ ok: true });
    await vi.waitFor(() => {
      expect(jobs.read(next.requestId)).toMatchObject({
        ok: true,
        value: { state: 'complete', suggestion: { startSource: 'pause', endSource: 'pause' } },
      });
    });
    expect(jobs.submit(next)).toEqual(jobs.read(next.requestId));
    expect(owner.snapshot().revision).toBe(2);
    expect(jobs.submit({ ...next, expectedRevision: 1 })).toMatchObject({
      ok: false,
      error: { code: 'REQUEST_REUSED' },
    });
    const cancelled = { ...next, requestId: 'cuts:cancelled' };
    expect(jobs.submit(cancelled).ok).toBe(true);
    expect(jobs.cancel(cancelled.requestId).ok).toBe(true);
    await vi.waitFor(() => {
      expect(jobs.read(cancelled.requestId)).toMatchObject({
        ok: true,
        value: { state: 'cancelled' },
      });
    });
    expect(owner.snapshot().revision).toBe(2);
  } finally {
    await jobs.dispose();
    await owner.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
