import type { McpServer } from '@modelcontextprotocol/server';
import { cutSuggestionRequestSchema } from '../../shared/cut-suggestion';
import type { CutSuggestionJobs } from '../voice/cut-suggestion-jobs';

export function registerCutSuggestionTools(server: McpServer, jobs: CutSuggestionJobs): void {
  server.registerTool(
    'suggest_cuts',
    {
      description:
        'Suggest cut times near selected transcript words, using nearby silence. Does not edit the project. Use a cuts: request ID, the current revision and zero-based firstWord and lastWord. Poll read_job; a word source means no suitable pause was found. The owner must listen to all cuts.',
      inputSchema: cutSuggestionRequestSchema,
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
}
