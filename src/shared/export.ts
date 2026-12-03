import { z } from 'zod';
import { resultSchema } from './result';
import { appErrorSchema } from './result';

export const exportRequestSchema = z.object({
  requestId: z.string().min(1).max(100).startsWith('export:'),
  expectedRevision: z.number().int().nonnegative(),
  slideId: z.uuid(),
  path: z.string().min(1).max(4096),
});
export type ExportRequest = z.infer<typeof exportRequestSchema>;
export const exportJobSchema = z.object({
  id: z.string(),
  revision: z.number().int().nonnegative(),
  slideId: z.uuid(),
  path: z.string(),
  state: z.enum(['queued', 'running', 'complete', 'failed', 'cancelled']),
  frames: z.number().int().nonnegative(),
  totalFrames: z.number().int().nonnegative(),
  elapsedMs: z.number().nonnegative().optional(),
  scenePeakBytes: z.number().nullable().optional(),
  encoderPeakBytes: z.number().nullable().optional(),
  error: appErrorSchema.optional(),
});
export type ExportJob = z.infer<typeof exportJobSchema>;

export const exportJobResultSchema = resultSchema(exportJobSchema);
export const exportLatestResultSchema = resultSchema(exportJobSchema.nullable());
