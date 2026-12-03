import type { McpServer } from '@modelcontextprotocol/server';
import { exportRequestSchema } from '../../shared/export';
import type { ExportJobs } from '../export/export-jobs';

export function registerExportTools(server: McpServer, jobs: ExportJobs): void {
  server.registerTool(
    'export_scene',
    {
      description:
        'Export one connected voice-led scene as a verified 1920 x 1080, 30 fps MP4. Use an export: request ID, current revision, slide ID and absolute MP4 path. Existing files are never replaced. Poll read_job for frames and status; cancel using cancel_job. No project changes.',
      inputSchema: exportRequestSchema,
      annotations: {
        readOnlyHint: false,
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
