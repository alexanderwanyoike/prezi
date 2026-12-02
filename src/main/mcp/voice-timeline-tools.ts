import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ProjectOwner } from '../project/project-owner';
import { readVoiceTimeline } from '../voice/read-voice-timeline';

export function registerVoiceTimelineTools(server: McpServer, owner: ProjectOwner): void {
  server.registerTool(
    'read_voice_timeline',
    {
      description:
        'Read exact spoken-word step start times and all missing, cut, flagged or out-of-order links. No project edit. Fix problems before voice playback or export.',
      inputSchema: z.object({
        slideId: z.uuid(),
        expectedRevision: z.number().int().nonnegative(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ slideId, expectedRevision }) => {
      const result = await readVoiceTimeline(owner, slideId, expectedRevision);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: { result },
        isError: !result.ok,
      };
    },
  );
}
