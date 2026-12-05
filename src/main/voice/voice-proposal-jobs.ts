import { createHash } from 'node:crypto';
import type { ProjectSnapshot } from '../../shared/project';
import type { ProjectOwner } from '../project/project-owner';
import type { MediaWork } from '../media/media-work';
import type { JoinedVoice } from './join-voice';
import { joinVoice } from './join-voice';
import { voiceProposalRequestSchema } from '../../shared/voice-proposal';
import type { VoiceProposalJob } from '../../shared/voice-proposal';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { linkedWords } from './linked-words';
import { reconcileVoiceLinks } from './reconcile-links';
import { checkPhraseRegistration, checkPhraseTimes } from './validate-phrases';

interface RecordEntry {
  fingerprint: string;
  job: VoiceProposalJob;
  controller: AbortController;
  audio?: JoinedVoice;
}

function active(entry: RecordEntry): boolean {
  return ['queued', 'running', 'complete'].includes(entry.job.state);
}

export class VoiceProposalJobs {
  private readonly records = new Map<string, RecordEntry>();

  private readonly running = new Set<Promise<void>>();

  private readonly unsubscribe: () => void;

  constructor(
    private readonly owner: ProjectOwner,
    private readonly work: MediaWork,
  ) {
    this.unsubscribe = owner.subscribe(({ revision }) => {
      this.records.forEach((entry) => {
        if (active(entry) && entry.job.revision !== revision) this.stop(entry.job.id, 'stale');
      });
    });
  }

  submit(input: unknown): Result<VoiceProposalJob> {
    const parsed = voiceProposalRequestSchema.safeParse(input);
    if (!parsed.success || !parsed.data.requestId.startsWith('proposal:'))
      return failure('INVALID_INPUT', 'Use valid phrases and a proposal: request ID.');
    const request = parsed.data;
    const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const existing = this.records.get(request.requestId);
    if (existing)
      return existing.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(existing.job) }
        : failure('REQUEST_REUSED', 'This request ID belongs to a different proposal.');
    const snapshot = this.owner.snapshot();
    if (snapshot.revision !== request.expectedRevision)
      return failure(
        'CONFLICT',
        'Read the latest project revision before proposing a voice track.',
      );
    const stage = snapshot.project.slides.find(({ id }) => id === request.slideId)?.stage;
    if (!stage) return failure('NOT_FOUND', 'Choose a connected stage for the voice proposal.');
    const takes = snapshot.project.takes ?? [];
    const registered = checkPhraseRegistration(request.phrases, takes);
    if (!registered.ok) return registered;
    if ([...this.records.values()].filter(active).length >= 4)
      return failure('CONFLICT', 'At most four active voice proposals are allowed.');
    const job: VoiceProposalJob = {
      id: request.requestId,
      revision: snapshot.revision,
      slideId: request.slideId,
      phrases: request.phrases,
      state: 'queued',
    };
    const controller = new AbortController();
    const entry: RecordEntry = { job, fingerprint, controller };
    this.records.set(job.id, entry);
    const task = checkPhraseTimes(
      request.phrases,
      (id) => this.owner.readTranscript(id),
      controller.signal,
    )
      .then(async (checked) => {
        if (!checked.ok) return checked;
        if (stage.links) {
          const lookup = await linkedWords(request.phrases, stage.links, (id) =>
            this.owner.readTranscript(id),
          );
          job.links = reconcileVoiceLinks(stage, request.phrases, lookup);
        }
        return joinVoice(
          this.work,
          {
            cuts: request.phrases,
            takes,
            pathForTake: (id) => this.owner.mediaPath(id),
          },
          controller.signal,
          () => {
            job.state = 'running';
          },
        );
      })
      .catch(() => failure('IO_ERROR', 'Could not make the proposed voice track.'))
      .then(async (result) => {
        if (
          !active(entry) ||
          controller.signal.aborted ||
          this.owner.snapshot().revision !== job.revision
        ) {
          if (result.ok) await result.value.dispose();
          if (active(entry)) this.stop(entry.job.id, 'stale');
        } else if (result.ok) {
          entry.audio = result.value;
          job.durationMs = result.value.durationMs;
          job.state = 'complete';
        } else {
          job.state = 'failed';
          job.error = result.error;
        }
        if (this.records.size > 32) {
          const oldest = [...this.records.values()].find((record) => !active(record));
          if (oldest) this.records.delete(oldest.job.id);
        }
      });
    this.track(task);
    return { ok: true, value: structuredClone(job) };
  }

  list(): VoiceProposalJob[] {
    return [...this.records.values()].slice(-32).map(({ job }) => structuredClone(job));
  }

  read(id: string): Result<VoiceProposalJob> {
    const entry = this.records.get(id);
    return entry
      ? { ok: true, value: structuredClone(entry.job) }
      : failure('NOT_FOUND', 'The voice proposal no longer exists.');
  }

  audioPath(id: string): string | undefined {
    const entry = this.records.get(id);
    return entry?.job.state === 'complete' && entry.job.revision === this.owner.snapshot().revision
      ? entry.audio?.path
      : undefined;
  }

  approve(id: string, expectedRevision: number): Result<ProjectSnapshot> {
    const entry = this.records.get(id);
    if (!entry) return failure('NOT_FOUND', 'The voice proposal no longer exists.');
    if (
      entry.job.state !== 'complete' ||
      !entry.audio ||
      entry.job.revision !== expectedRevision ||
      this.owner.snapshot().revision !== expectedRevision
    )
      return failure('CONFLICT', 'This voice proposal is out of date or not ready.');
    entry.job.state = 'approved';
    const result = this.owner.approveVoiceTrack(
      entry.job.slideId,
      expectedRevision,
      entry.job.phrases,
      entry.job.links,
    );
    if (result.ok) this.stop(id, 'approved');
    else entry.job.state = 'complete';
    return result;
  }

  cancel(id: string): Result<VoiceProposalJob> {
    const entry = this.records.get(id);
    if (entry && (active(entry) || entry.job.state === 'stale' || entry.job.state === 'failed'))
      this.stop(entry.job.id, 'cancelled');
    return this.read(id);
  }

  private stop(id: string, state: 'stale' | 'cancelled' | 'approved'): void {
    const entry = this.records.get(id);
    if (!entry) return;
    entry.controller.abort();
    entry.job.state = state;
    const { audio } = entry;
    delete entry.audio;
    if (audio)
      this.track(
        audio.dispose().catch(() => {
          process.stderr.write('Could not remove a temporary voice proposal.\n');
        }),
      );
  }

  private track(task: Promise<void>): void {
    this.running.add(task);
    void task
      .finally(() => {
        this.running.delete(task);
      })
      .catch(() => undefined);
  }

  async dispose(): Promise<void> {
    this.unsubscribe();
    this.records.forEach((entry) => {
      if (active(entry)) this.stop(entry.job.id, 'cancelled');
    });
    await Promise.allSettled(this.running);
    this.records.clear();
  }
}
