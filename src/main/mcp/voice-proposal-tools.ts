import type { McpServer } from '@modelcontextprotocol/server';
import { retakeRequestSchema } from '../../shared/retake';
import { voiceProposalRequestSchema } from '../../shared/voice-proposal';
import type { VoiceProposalJobs } from '../voice/voice-proposal-jobs';

export function registerVoiceProposalTools(server: McpServer, jobs: VoiceProposalJobs): void {
  server.registerTool(
    'propose_voice_track',
    {
      description:
        'Propose an ordered voice track for a connected stage using transcript word positions and exact cut times. Makes temporary audio but does not edit the project. Use a proposal: request ID and current revision. Poll read_job; cancel with cancel_job. Only the owner can approve a proposal in Prezi.',
      inputSchema: voiceProposalRequestSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) => {
      const result = jobs.submit(input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: { result },
        isError: !result.ok,
      };
    },
  );
  server.registerTool(
    'propose_retake',
    {
      description:
        'Replace a selected word range in an approved phrase with a line from a transcribed take. Prezi preserves surrounding audio, moves unique word matches and flags ambiguous links. Creates a temporary proposal only. Use a proposal: request ID and current revision; poll read_job. The owner must approve in Prezi.',
      inputSchema: retakeRequestSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      const result = await jobs.submitRetake(input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: { result },
        isError: !result.ok,
      };
    },
  );
}
