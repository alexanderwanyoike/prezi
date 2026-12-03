import type { ProjectOwner } from '../project/project-owner';
import type { MediaWork } from '../media/media-work';
import type { VoiceProposalJobs } from './voice-proposal-jobs';
import type { JoinedVoice } from './join-voice';
import { joinVoice } from './join-voice';
import type {
  VoiceApprovalRequest,
  VoiceAudition,
  VoiceListenRequest,
} from '../../shared/voice-review';
import type { ProjectSnapshot } from '../../shared/project';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

interface Audition extends VoiceAudition {
  request: VoiceListenRequest;
  revision: number;
  path: string;
  proposalPath: string;
  owned?: JoinedVoice;
}

export class VoiceReviewAudio {
  private audition?: Audition;

  private generation = 0;

  private controller?: AbortController;

  private readonly pending = new Set<Promise<unknown>>();

  private readonly unsubscribe: () => void;

  constructor(
    private readonly owner: ProjectOwner,
    private readonly jobs: VoiceProposalJobs,
    private readonly work: MediaWork,
  ) {
    let { revision } = owner.snapshot();
    this.unsubscribe = owner.subscribe((snapshot) => {
      if (snapshot.revision === revision) return;
      revision = snapshot.revision;
      this.generation += 1;
      this.controller?.abort();
      this.track(this.clear());
    });
  }

  listen(request: VoiceListenRequest): Promise<Result<VoiceAudition>> {
    const task = this.prepare(request);
    this.track(task);
    return task;
  }

  private async prepare(request: VoiceListenRequest): Promise<Result<VoiceAudition>> {
    this.generation += 1;
    const attempt = this.generation;
    this.controller?.abort();
    await this.clear();
    if (attempt !== this.generation) return failure('CANCELLED', 'Audio selection changed.');
    const proposal = this.jobs.read(request.proposalId);
    if (!proposal.ok) return proposal;
    const snapshot = this.owner.snapshot();
    if (proposal.value.state !== 'complete' || proposal.value.revision !== snapshot.revision)
      return failure('CONFLICT', 'This proposal is not ready or is out of date.');
    const controller = new AbortController();
    this.controller = controller;
    const proposalPath = this.jobs.audioPath(request.proposalId);
    if (!proposalPath) return failure('NOT_FOUND', 'The proposal audio is missing.');
    let path = proposalPath;
    let { durationMs } = proposal.value;
    let owned: JoinedVoice | undefined;
    if (request.version === 'current') {
      const phrases = snapshot.project.slides.find(({ id }) => id === proposal.value.slideId)?.stage
        ?.phrases;
      if (!phrases) return failure('NOT_FOUND', 'There is no approved voice track.');
      const joined = await joinVoice(
        this.work,
        {
          cuts: phrases,
          takes: snapshot.project.takes ?? [],
          pathForTake: (id) => this.owner.mediaPath(id),
        },
        controller.signal,
      );
      if (!joined.ok) return joined;
      owned = joined.value;
      path = owned.path;
      durationMs = owned.durationMs;
    }
    if (
      attempt !== this.generation ||
      controller.signal.aborted ||
      this.jobs.audioPath(request.proposalId) !== proposalPath
    ) {
      if (owned) await owned.dispose().catch(() => undefined);
      return failure('CONFLICT', 'The proposal changed during audio preparation.');
    }
    if (!path || durationMs === undefined)
      return failure('NOT_FOUND', 'The voice audio is missing.');
    const id = crypto.randomUUID();
    const url = `prezi-media://voice/${id}`;
    this.audition = {
      id,
      url,
      durationMs,
      request,
      revision: snapshot.revision,
      path,
      proposalPath,
      ...(owned ? { owned } : {}),
    };
    return { ok: true, value: { id, url, durationMs } };
  }

  path(id: string): string | undefined {
    const { audition } = this;
    if (
      audition?.id !== id ||
      audition.revision !== this.owner.snapshot().revision ||
      this.jobs.audioPath(audition.request.proposalId) !== audition.proposalPath
    )
      return undefined;
    return audition.path;
  }

  approve(request: VoiceApprovalRequest): Result<ProjectSnapshot> {
    const { audition } = this;
    if (
      request.auditionId !== audition?.id ||
      request.proposalId !== audition.request.proposalId ||
      audition.request.version !== 'proposed' ||
      audition.revision !== request.expectedRevision ||
      !this.path(audition.id)
    )
      return failure('CONFLICT', 'Play this exact proposal before approving it.');
    return this.jobs.approve(request.proposalId, request.expectedRevision);
  }

  async release(id: string): Promise<void> {
    if (this.audition?.id === id) {
      this.generation += 1;
      this.controller?.abort();
      await this.clear();
    }
  }

  private async clear(): Promise<void> {
    const owned = this.audition?.owned;
    delete this.audition;
    if (owned) await owned.dispose().catch(() => undefined);
  }

  private track(task: Promise<unknown>): void {
    this.pending.add(task);
    void task
      .finally(() => {
        this.pending.delete(task);
      })
      .catch(() => undefined);
  }

  async dispose(): Promise<void> {
    this.unsubscribe();
    this.generation += 1;
    this.controller?.abort();
    await this.clear();
    await Promise.allSettled(this.pending);
  }
}
