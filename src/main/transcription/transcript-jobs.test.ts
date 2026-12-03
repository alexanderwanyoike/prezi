import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test, vi } from 'vitest';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { ProjectOwner } from '../project/project-owner';
import { TranscriptionJobs } from './transcription-jobs';
import type { TranscriptWord } from '../../shared/transcript';
import type { Result } from '../../shared/result';

const words: TranscriptWord[] = [
  { position: 0, text: 'Hello', startMs: 100, endMs: 250 },
  { position: 1, text: 'there', startMs: 300, endMs: 600 },
];

test('installs one immutable transcript after a job and restores it from an archive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prezi-transcript-'));
  const owner = new ProjectOwner();
  const reopened = new ProjectOwner();
  const jobs = new TranscriptionJobs(owner, () => Promise.resolve({ ok: true, value: words }));
  try {
    const path = join(dir, 'take.wav');
    await writeFile(path, voiceRecording());
    expect((await owner.importTake(path, 0)).ok).toBe(true);
    const takeId = owner.snapshot().project.takes?.[0]?.id;
    if (!takeId) throw new Error('Missing take');
    const request = { requestId: 'transcript:first', expectedRevision: 1, takeId };
    expect(jobs.submit(request)).toMatchObject({ ok: true });
    await vi.waitFor(() => {
      expect(jobs.read(request.requestId)).toMatchObject({
        ok: true,
        value: { state: 'complete' },
      });
    });
    expect(jobs.submit(request)).toEqual(jobs.read(request.requestId));
    expect(owner.snapshot().revision).toBe(2);
    expect(await owner.readTranscript(takeId)).toEqual({ ok: true, value: words });
    expect(owner.undo(2).ok).toBe(true);
    expect((await owner.readTranscript(takeId)).ok).toBe(false);
    expect(owner.redo(3).ok).toBe(true);
    const file = join(dir, 'before.prezi');
    const moved = join(dir, 'after.prezi');
    expect((await owner.save(file)).ok).toBe(true);
    await rename(file, moved);
    expect((await reopened.open(moved, 0)).ok).toBe(true);
    expect(await reopened.readTranscript(takeId)).toEqual({ ok: true, value: words });
  } finally {
    await jobs.dispose();
    await owner.dispose();
    await reopened.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);

test('keeps a valid transcription after an unrelated project edit, but not a cancelled result', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prezi-stale-transcript-'));
  const owner = new ProjectOwner();
  let finish: (result: Result<TranscriptWord[]>) => void = () => undefined;
  const jobs = new TranscriptionJobs(
    owner,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  try {
    const path = join(dir, 'take.wav');
    await writeFile(path, voiceRecording());
    expect((await owner.importTake(path, 0)).ok).toBe(true);
    const takeId = owner.snapshot().project.takes?.[0]?.id;
    if (!takeId) throw new Error('Missing take');
    const request = { requestId: 'transcript:cancelled', expectedRevision: 1, takeId };
    expect(jobs.submit(request).ok).toBe(true);
    expect(jobs.cancel(request.requestId).ok).toBe(true);
    finish({ ok: true, value: words });
    await vi.waitFor(() => {
      expect(jobs.read(request.requestId)).toMatchObject({
        ok: true,
        value: { state: 'cancelled' },
      });
    });
    const next = { ...request, requestId: 'transcript:stale' };
    expect(jobs.submit(next).ok).toBe(true);
    expect(
      owner.edit({
        requestId: 'rename',
        expectedRevision: 1,
        label: 'Rename',
        operations: [{ type: 'renameProject', name: 'Changed' }],
      }).ok,
    ).toBe(true);
    finish({ ok: true, value: words });
    await vi.waitFor(() => {
      expect(jobs.read(next.requestId)).toMatchObject({
        ok: true,
        value: { state: 'complete' },
      });
    });
    expect(await owner.readTranscript(takeId)).toEqual({ ok: true, value: words });
    expect(owner.snapshot().revision).toBe(3);
    expect(owner.snapshot().project.name).toBe('Changed');
  } finally {
    await jobs.dispose();
    await owner.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);

test('refuses a finished transcription when the take import was undone during the job', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prezi-removed-take-'));
  const owner = new ProjectOwner();
  let finish: (result: Result<TranscriptWord[]>) => void = () => undefined;
  const jobs = new TranscriptionJobs(owner, (_path, _take, _signal, started) => {
    started();
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  try {
    const path = join(dir, 'take.wav');
    await writeFile(path, voiceRecording());
    expect((await owner.importTake(path, 0)).ok).toBe(true);
    const takeId = owner.snapshot().project.takes?.[0]?.id;
    if (!takeId) throw new Error('Missing take');
    const requestId = 'transcript:removed';
    expect(jobs.submit({ requestId, expectedRevision: 1, takeId })).toMatchObject({
      ok: true,
      value: { state: 'running' },
    });
    expect(owner.undo(1).ok).toBe(true);
    const undone = owner.snapshot();
    finish({ ok: true, value: words });
    await vi.waitFor(() => {
      expect(jobs.read(requestId)).toMatchObject({
        ok: true,
        value: { state: 'failed', error: { code: 'CONFLICT' } },
      });
    });
    expect(owner.snapshot()).toEqual(undone);
    expect((await owner.readTranscript(takeId)).ok).toBe(false);
  } finally {
    finish({ ok: true, value: words });
    await jobs.dispose();
    await owner.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);
