import { createHash } from 'node:crypto';
import { extname, isAbsolute } from 'node:path';
import { exportRequestSchema } from '../../shared/export';
import type { ExportJob, ExportRequest } from '../../shared/export';
import type { Result } from '../../shared/result';
import { failure } from '../../shared/result';
import type { ExportOutcome } from './export-voice-scene';

type Execute = (
  request: ExportRequest,
  signal: AbortSignal,
  progress: (completed: number, total: number) => void,
  started: () => void,
  replaceExisting: boolean,
) => Promise<Result<ExportOutcome>>;
interface Entry {
  job: ExportJob;
  fingerprint: string;
  controller: AbortController;
}
const active = (job: ExportJob) => job.state === 'queued' || job.state === 'running';

export class ExportJobs {
  private readonly records = new Map<string, Entry>();

  private task: Promise<void> | undefined;

  private closed = false;

  constructor(
    private readonly revision: () => number,
    private readonly execute: Execute,
  ) {}

  latest(): ExportJob | null {
    const entry = [...this.records.values()].at(-1);
    return entry ? structuredClone(entry.job) : null;
  }

  submit(input: unknown): Result<ExportJob> {
    return this.start(input, false);
  }

  submitOwner(input: unknown, replaceExisting: boolean): Result<ExportJob> {
    return this.start(input, replaceExisting);
  }

  private start(input: unknown, replaceExisting: boolean): Result<ExportJob> {
    const parsed = exportRequestSchema.safeParse(input);
    if (
      !parsed.success ||
      !isAbsolute(parsed.data.path) ||
      extname(parsed.data.path).toLowerCase() !== '.mp4'
    )
      return failure('INVALID_INPUT', 'Use an export: request ID and an absolute MP4 path.');
    const request = parsed.data;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ request, replaceExisting }))
      .digest('hex');
    const existing = this.records.get(request.requestId);
    if (existing)
      return existing.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(existing.job) }
        : failure('REQUEST_REUSED', 'This request ID belongs to another export.');
    if (this.closed) return failure('CANCELLED', 'The export service is closing.');
    if (this.task || this.revision() !== request.expectedRevision)
      return failure('CONFLICT', 'Finish the current export and read the latest project revision.');
    const controller = new AbortController();
    const job: ExportJob = {
      id: request.requestId,
      revision: request.expectedRevision,
      slideId: request.slideId,
      path: request.path,
      state: 'queued',
      frames: 0,
      totalFrames: 0,
    };
    this.records.set(job.id, { job, fingerprint, controller });
    if (this.records.size > 32) {
      const oldest = this.records.keys().next().value;
      if (oldest) this.records.delete(oldest);
    }
    const run = Promise.resolve()
      .then(() =>
        this.execute(
          request,
          controller.signal,
          (frames, totalFrames) => {
            job.frames = frames;
            job.totalFrames = totalFrames;
          },
          () => {
            job.state = 'running';
          },
          replaceExisting,
        ),
      )
      .then((result) => {
        if (result.ok) {
          job.state = 'complete';
          job.frames = result.value.frames;
          job.totalFrames = result.value.frames;
          job.elapsedMs = result.value.elapsedMs;
          job.scenePeakBytes = result.value.scenePeakBytes;
          job.encoderPeakBytes = result.value.encoderPeakBytes;
        } else {
          job.state = result.error.code === 'CANCELLED' ? 'cancelled' : 'failed';
          job.error = result.error;
        }
      })
      .catch(() => {
        job.state = 'failed';
        job.error = { code: 'IO_ERROR', message: 'Could not finish the export.' };
      })
      .finally(() => {
        this.task = undefined;
      });
    this.task = run;
    return { ok: true, value: structuredClone(job) };
  }

  read(id: string): Result<ExportJob> {
    const entry = this.records.get(id);
    return entry
      ? { ok: true, value: structuredClone(entry.job) }
      : failure('NOT_FOUND', 'The export job was not found.');
  }

  cancel(id: string): Result<ExportJob> {
    const entry = this.records.get(id);
    if (!entry) return failure('NOT_FOUND', 'The export job was not found.');
    if (active(entry.job)) entry.controller.abort();
    return this.read(id);
  }

  async dispose(): Promise<void> {
    this.closed = true;
    this.records.forEach(({ job, controller }) => {
      if (active(job)) controller.abort();
    });
    await this.task;
  }
}
