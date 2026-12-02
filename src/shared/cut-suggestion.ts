import { z } from 'zod';
import { transcriptWordLimit } from './voice-take';
import type { AppError } from './result';

export const cutSuggestionRequestSchema = z
  .object({
    requestId: z.string().min(1).max(100),
    expectedRevision: z.number().int().nonnegative(),
    takeId: z.uuid(),
    firstWord: z
      .number()
      .int()
      .min(0)
      .max(transcriptWordLimit - 1),
    lastWord: z
      .number()
      .int()
      .min(0)
      .max(transcriptWordLimit - 1),
  })
  .refine((request) => request.firstWord <= request.lastWord);
export type CutSuggestionRequest = z.infer<typeof cutSuggestionRequestSchema>;

export interface CutSuggestion {
  takeId: string;
  firstWord: number;
  lastWord: number;
  startMs: number;
  endMs: number;
  startSource: 'pause' | 'word';
  endSource: 'pause' | 'word';
}

export interface CutSuggestionJob {
  id: string;
  revision: number;
  state: 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';
  suggestion?: CutSuggestion;
  error?: AppError;
}
