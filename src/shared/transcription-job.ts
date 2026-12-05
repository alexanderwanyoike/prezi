import { z } from 'zod';
import type { AppError } from './result';

export const transcriptionRequestSchema = z.object({
  requestId: z.string().min(1).max(100),
  expectedRevision: z.number().int().nonnegative(),
  takeId: z.uuid(),
});
export type TranscriptionRequest = z.infer<typeof transcriptionRequestSchema>;
export interface TranscriptionJob {
  id: string;
  takeId: string;
  state: 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';
  revision?: number;
  error?: AppError;
}
