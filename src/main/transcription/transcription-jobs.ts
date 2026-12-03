import { createHash } from 'node:crypto';
import type { ProjectOwner } from '../project/project-owner';
import { transcriptionRequestSchema } from '../../shared/transcription-job';
import type { TranscriptionJob } from '../../shared/transcription-job';
import type { TranscriptWord } from '../../shared/transcript';
import type { VoiceTake } from '../../shared/voice-take';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export type Transcribe = (
  path: string,
  take: VoiceTake,
  signal: AbortSignal,
  started: () => void,
) => Promise<Result<TranscriptWord[]>>;

export class TranscriptionJobs {
  private readonly records = new Map<string, { fingerprint: string; job: TranscriptionJob }>();

  private readonly controllers = new Map<string, AbortController>();

  private readonly running = new Set<Promise<void>>();

  constructor(
    private readonly owner: ProjectOwner,
    private readonly transcribe: Transcribe,
  ) {}

  submit(input: unknown): Result<TranscriptionJob> {
    const parsed = transcriptionRequestSchema.safeParse(input);
    if (!parsed.success) return failure('INVALID_INPUT', 'The transcription request is invalid.');
    const request = parsed.data;
    if (!request.requestId.startsWith('transcript:'))
      return failure('INVALID_INPUT', 'Use a transcript: request ID.');
    const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const existing = this.records.get(request.requestId);
    if (existing)
      return existing.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(existing.job) }
        : failure('REQUEST_REUSED', 'The request ID belongs to another transcription.');
    const snapshot = this.owner.snapshot();
    if (request.expectedRevision !== snapshot.revision)
      return failure('CONFLICT', 'Read the latest project revision before transcribing.');
    const take = snapshot.project.takes?.find(({ id }) => id === request.takeId);
    const path = this.owner.mediaPath(request.takeId);
    if (!take || !path) return failure('NOT_FOUND', 'The recording no longer exists.');
    if (take.transcriptId)
      return failure('CONFLICT', 'This take already has an immutable transcript.');
    if (this.controllers.size >= 4) return failure('CONFLICT', 'The transcription queue is full.');
    const controller = new AbortController();
    const job: TranscriptionJob = { id: request.requestId, takeId: take.id, state: 'queued' };
    this.records.set(job.id, { fingerprint, job });
    this.controllers.set(job.id, controller);
    const running = this.transcribe(path, take, controller.signal, () => {
      job.state = 'running';
    })
      .then(async (result) => {
        if (controller.signal.aborted) return failure('CANCELLED', 'Transcription cancelled.');
        if (!result.ok) return result;
        const current = this.owner.snapshot();
        const currentTake = current.project.takes?.find(({ id }) => id === take.id);
        if (
          current.project.id !== snapshot.project.id ||
          this.owner.mediaPath(take.id) !== path ||
          !currentTake ||
          currentTake.durationMs !== take.durationMs ||
          currentTake.extension !== take.extension ||
          currentTake.transcriptId
        )
          return failure('CONFLICT', 'The voice take changed during transcription.');
        return this.owner.installTranscript(
          take.id,
          current.revision,
          result.value,
          controller.signal,
        );
      })
      .catch(() => failure('IO_ERROR', 'Transcription could not finish.'))
      .then((result) => {
        this.controllers.delete(job.id);
        if (result.ok) {
          job.state = 'complete';
          job.revision = result.value.revision;
        } else if (controller.signal.aborted) job.state = 'cancelled';
        else {
          job.state = 'failed';
          job.error = result.error;
        }
        if (this.records.size > 32) {
          const oldest = [...this.records.keys()].find((id) => !this.controllers.has(id));
          if (oldest) this.records.delete(oldest);
        }
      });
    this.running.add(running);
    void running.finally(() => {
      this.running.delete(running);
    });
    return { ok: true, value: structuredClone(job) };
  }

  read(id: string): Result<TranscriptionJob> {
    const record = this.records.get(id);
    return record
      ? { ok: true, value: structuredClone(record.job) }
      : failure('NOT_FOUND', 'The transcription job no longer exists.');
  }

  cancel(id: string): Result<TranscriptionJob> {
    const controller = this.controllers.get(id);
    if (controller) controller.abort();
    return this.read(id);
  }

  async dispose(): Promise<void> {
    this.controllers.forEach((controller) => {
      controller.abort();
    });
    await Promise.allSettled(this.running);
  }
}
