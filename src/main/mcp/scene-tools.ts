import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { JobServices } from './job-services';
import type { SceneJobs } from '../source/scene-jobs';
import { sceneJobRequestSchema } from '../../shared/scene-jobs';
import type { Result } from '../../shared/result';

function respond(result: Result<unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    structuredContent: { result },
    isError: !result.ok,
  };
}
export function registerSceneTools(
  server: McpServer,
  jobs: SceneJobs,
  services: JobServices,
): void {
  const { previews, transitions, transcriptions, cuts, proposals, exports } = services;
  const route = (id: string) => {
    if (id.startsWith('export:') && exports) return exports;
    if (id.startsWith('proposal:') && proposals) return proposals;
    if (id.startsWith('cuts:') && cuts) return cuts;
    if (id.startsWith('transcript:') && transcriptions) return transcriptions;
    if (id.startsWith('transition:') && transitions) return transitions;
    if (id.startsWith('preview:') && previews) return previews;
    return jobs;
  };
  server.registerTool(
    'compile_scene',
    {
      description:
        'Compile a custom React/Remotion scene with declared editable fields and layers. The serial job validates it in an isolated renderer before one revision-guarded Undo action replaces the working scene. Read read_job until complete; errors preserve working content. Retry the same requestId/payload.',
      inputSchema: sceneJobRequestSchema.extend({ label: z.string().min(1).max(90) }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) => respond(jobs.submit({ ...input, label: `Agent: ${input.label}` })),
  );
  server.registerTool(
    'read_job',
    {
      description:
        'Read the status and results of a bounded scene or media job. Scene jobs report accepted revisions, previews report captured revisions, and voice proposals report their source revision.',
      inputSchema: z.object({ jobId: z.string().min(1).max(100) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => respond(route(input.jobId).read(input.jobId)),
  );
  server.registerTool(
    'cancel_job',
    {
      description:
        'Cancel queued or running work, or discard a temporary voice proposal. Accepted changes remain in shared Undo history.',
      inputSchema: z.object({ jobId: z.string().min(1).max(100) }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) => respond(route(input.jobId).cancel(input.jobId)),
  );
}
