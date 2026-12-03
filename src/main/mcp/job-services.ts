import type { ExportJobs } from '../export/export-jobs';
import type { SceneJobs } from '../source/scene-jobs';
import type { PreviewJobs } from '../previews/preview-jobs';
import type { TransitionJobs } from '../transitions/transition-jobs';
import type { TranscriptionJobs } from '../transcription/transcription-jobs';
import type { VoiceProposalJobs } from '../voice/voice-proposal-jobs';
import type { CutSuggestionJobs } from '../voice/cut-suggestion-jobs';

export interface JobServices {
  exports?: ExportJobs;
  scenes?: SceneJobs;
  previews?: PreviewJobs;
  transitions?: TransitionJobs;
  transcriptions?: TranscriptionJobs;
  cuts?: CutSuggestionJobs;
  proposals?: VoiceProposalJobs;
}
