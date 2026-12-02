import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ProjectOwner } from '../project/project-owner';
import type { TranscriptionJobs } from '../transcription/transcription-jobs';
import { transcriptionRequestSchema } from '../../shared/transcription-job';
import type { Result } from '../../shared/result';

function respond(result: Result<unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    structuredContent: { result },
    isError: !result.ok,
  };
}

export function registerTranscriptionTools(
  server: McpServer,
  owner: ProjectOwner,
  jobs: TranscriptionJobs,
): void {
  server.registerTool(
    'transcribe_take',
    {
      description:
        'Start local transcription of a copied voice take. Use the current revision and a transcript: requestId. Poll read_job and cancel with cancel_job. No recording is sent externally.',
      inputSchema: transcriptionRequestSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) => respond(jobs.submit(input)),
  );
  server.registerTool(
    'read_transcript',
    {
      description:
        'Read an immutable transcript by take ID in bounded word pages. Positions are zero based.',
      inputSchema: z.object({
        takeId: z.uuid(),
        offset: z.number().int().nonnegative().default(0),
        count: z.number().int().min(1).max(200).default(100),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ takeId, offset, count }) => {
      const result = await owner.readTranscript(takeId);
      return respond(
        result.ok
          ? {
              ok: true,
              value: {
                takeId,
                offset,
                total: result.value.length,
                words: result.value.slice(offset, offset + count),
              },
            }
          : result,
      );
    },
  );
}
