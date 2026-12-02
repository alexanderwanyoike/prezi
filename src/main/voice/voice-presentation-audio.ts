import type { ProjectOwner } from '../project/project-owner';
import type { MediaWork } from '../media/media-work';
import type { VoicePlaybackPlan, VoicePlaybackRequest } from '../../shared/voice-playback';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { joinVoice } from './join-voice';
import type { JoinedVoice } from './join-voice';
import { readVoiceTimeline } from './read-voice-timeline';

interface PlaybackFile {
  id: string;
  revision: number;
  voice: JoinedVoice;
}

export class VoicePresentationAudio {
  private active?: PlaybackFile;

  private generation = 0;

  private controller?: AbortController;

  private readonly pending = new Set<Promise<unknown>>();

  private readonly unsubscribe: () => void;

  constructor(
    private readonly owner: ProjectOwner,
    private readonly work: MediaWork,
  ) {
    let revision = owner.snapshot().revision;
    this.unsubscribe = owner.subscribe((snapshot) => {
      if (snapshot.revision === revision) return;
      revision = snapshot.revision;
      this.track(this.reset());
    });
  }

  prepare(request: VoicePlaybackRequest): Promise<Result<VoicePlaybackPlan>> {
    const task = this.create(request);
    this.track(task);
    return task;
  }

  private async create(request: VoicePlaybackRequest): Promise<Result<VoicePlaybackPlan>> {
    const previous = this.reset();
    const attempt = this.generation;
    await previous;
    if (attempt !== this.generation)
      return failure('CANCELLED', 'Voice playback selection changed.');
    const controller = new AbortController();
    this.controller = controller;
    const timeline = await readVoiceTimeline(this.owner, request.slideId, request.expectedRevision);
    if (!timeline.ok) return timeline;
    const problem = timeline.value.problems[0];
    if (problem) return failure('INVALID_INPUT', problem.message);
    const snapshot = this.owner.snapshot();
    const phrases = snapshot.project.slides.find(({ id }) => id === request.slideId)?.stage
      ?.phrases;
    if (!phrases) return failure('NOT_FOUND', 'The stage has no approved voice track.');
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
    if (
      controller.signal.aborted ||
      attempt !== this.generation ||
      this.owner.snapshot().revision !== request.expectedRevision
    ) {
      await joined.value.dispose().catch(() => undefined);
      return failure('CONFLICT', 'The project changed while preparing voice playback.');
    }
    if (joined.value.durationMs !== timeline.value.durationMs) {
      await joined.value.dispose().catch(() => undefined);
      return failure('IO_ERROR', 'Voice audio length does not match the timeline.');
    }
    const id = crypto.randomUUID();
    this.active = { id, revision: snapshot.revision, voice: joined.value };
    return {
      ok: true,
      value: {
        id,
        track: { url: `prezi-media://voice/${id}`, frameCount: timeline.value.frameCount },
        timeline: timeline.value,
      },
    };
  }

  path(id: string): string | undefined {
    return this.active?.id === id && this.active.revision === this.owner.snapshot().revision
      ? this.active.voice.path
      : undefined;
  }

  async release(id: string): Promise<void> {
    if (this.active?.id === id) await this.reset();
  }

  async cancelPreparation(): Promise<void> {
    if (!this.active) await this.reset();
  }

  private async reset(): Promise<void> {
    this.generation += 1;
    this.controller?.abort();
    const voice = this.active?.voice;
    delete this.active;
    if (voice) await voice.dispose().catch(() => undefined);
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
    await this.reset();
    await Promise.allSettled(this.pending);
  }
}
