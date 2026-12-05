import { createHash } from 'node:crypto';
import type { ProjectOwner } from '../project/project-owner';
import type { MediaWork } from '../media/media-work';
import { cutSuggestionRequestSchema } from '../../shared/cut-suggestion';
import type { CutSuggestionJob } from '../../shared/cut-suggestion';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { suggestCuts } from './suggest-cuts';

export class CutSuggestionJobs {
  private readonly records = new Map<string, { fingerprint: string; job: CutSuggestionJob }>();

  private readonly controllers = new Map<string, AbortController>();

  private readonly running = new Set<Promise<void>>();

  constructor(
    private readonly owner: ProjectOwner,
    private readonly work: MediaWork,
  ) {}

  submit(input: unknown): Result<CutSuggestionJob> {
    const parsed = cutSuggestionRequestSchema.safeParse(input);
    if (!parsed.success || !parsed.data.requestId.startsWith('cuts:'))
      return failure('INVALID_INPUT', 'Use valid word positions and a cuts: request ID.');
    const request = parsed.data;
    const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const existing = this.records.get(request.requestId);
    if (existing)
      return existing.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(existing.job) }
        : failure('REQUEST_REUSED', 'This request ID belongs to another cut suggestion.');
    const snapshot = this.owner.snapshot();
    if (request.expectedRevision !== snapshot.revision)
      return failure('CONFLICT', 'Read the latest revision before suggesting cuts.');
    const take = snapshot.project.takes?.find(({ id }) => id === request.takeId);
    const path = this.owner.mediaPath(request.takeId);
    if (!take || !path || take.transcriptWordCount === undefined)
      return failure('NOT_FOUND', 'The voice take or its transcript is missing.');
    if (request.lastWord >= take.transcriptWordCount)
      return failure('INVALID_INPUT', 'Choose valid word positions from the take.');
    if (this.controllers.size >= 4) return failure('CONFLICT', 'The cut suggestion queue is full.');
    const job: CutSuggestionJob = {
      id: request.requestId,
      state: 'queued',
      revision: snapshot.revision,
    };
    const controller = new AbortController();
    this.records.set(job.id, { job, fingerprint });
    this.controllers.set(job.id, controller);
    const running = this.owner
      .readTranscript(take.id)
      .then(async (words) => {
        if (!words.ok) return words;
        return suggestCuts(
          this.work,
          {
            path,
            take,
            words: words.value,
            firstWord: request.firstWord,
            lastWord: request.lastWord,
          },
          controller.signal,
          () => {
            job.state = 'running';
          },
        );
      })
      .catch(() => failure('IO_ERROR', 'Could not suggest audio cuts.'))
      .then((result) => {
        this.controllers.delete(job.id);
        if (controller.signal.aborted) job.state = 'cancelled';
        else if (result.ok && this.owner.snapshot().revision === job.revision) {
          job.state = 'complete';
          job.suggestion = result.value;
        } else {
          job.state = 'failed';
          job.error = result.ok
            ? { code: 'CONFLICT', message: 'The project changed while suggesting cuts.' }
            : result.error;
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

  read(id: string): Result<CutSuggestionJob> {
    const record = this.records.get(id);
    return record
      ? { ok: true, value: structuredClone(record.job) }
      : failure('NOT_FOUND', 'The cut suggestion job no longer exists.');
  }

  cancel(id: string): Result<CutSuggestionJob> {
    this.controllers.get(id)?.abort();
    return this.read(id);
  }

  async dispose(): Promise<void> {
    this.controllers.forEach((controller) => {
      controller.abort();
    });
    await Promise.allSettled(this.running);
  }
}
