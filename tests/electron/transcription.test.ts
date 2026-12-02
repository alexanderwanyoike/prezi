import { _electron as electron, expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { voiceRecording } from '../fixtures/voice-recording';
import { connectDesktopMcp } from './mcp-client';

const takeResult = z.object({
  result: z.object({
    ok: z.literal(true),
    value: z.object({
      revision: z.number(),
      project: z.object({ takes: z.array(z.object({ id: z.uuid() })) }),
    }),
  }),
});

test('transcription MCP jobs report missing local tools without changing the project', async () => {
  const profile = test.info().outputPath('profile');
  const path = test.info().outputPath('recording.wav');
  await writeFile(path, voiceRecording());
  const desktop = await electron.launch({
    args: [resolve('.'), `--user-data-dir=${profile}`],
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[0] !== 'ELECTRON_RUN_AS_NODE',
        ),
      ),
      PREZI_MCP_PORT: '0',
      PREZI_WHISPER_CLI: test.info().outputPath('missing-whisper'),
    },
  });
  const client = await connectDesktopMcp(profile);
  try {
    await desktop.evaluate(({ dialog }) => {
      Object.assign(dialog, {
        showMessageBox: () => Promise.resolve({ response: 1, checkboxChecked: false }),
      });
    });
    const page = await desktop.firstWindow();
    await expect(page.getByRole('button', { name: 'Add take' })).toBeVisible();
    expect((await client.listTools()).tools.map(({ name }) => name)).toContain('transcribe_take');
    const added = await client.callTool({
      name: 'import_take',
      arguments: { path, expectedRevision: 0, requestId: 'import' },
    });
    const { revision, project } = takeResult.parse(added.structuredContent).result.value;
    const take = project.takes[0];
    if (!take) throw new Error('Missing take');
    const arguments_ = {
      requestId: 'transcript:missing',
      expectedRevision: revision,
      takeId: take.id,
    };
    expect(
      (await client.callTool({ name: 'transcribe_take', arguments: arguments_ })).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId: arguments_.requestId } }))
            .structuredContent,
      )
      .toMatchObject({
        result: { ok: true, value: { state: 'failed', error: { code: 'NOT_FOUND' } } },
      });
    expect(
      (await client.callTool({ name: 'read_project', arguments: {} })).structuredContent,
    ).toMatchObject({ result: { ok: true, value: { revision } } });
    expect(
      (await client.callTool({ name: 'read_transcript', arguments: { takeId: take.id } }))
        .structuredContent,
    ).toMatchObject({ result: { ok: false } });
  } finally {
    await client.close();
    await desktop.close();
  }
});
