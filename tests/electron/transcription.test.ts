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
    const tools = (await client.listTools()).tools.map(({ name }) => name);
    expect(tools).toContain('transcribe_take');
    expect(tools).toContain('suggest_cuts');
    const added = await client.callTool({
      name: 'import_take',
      arguments: { path, expectedRevision: 0, requestId: 'import' },
    });
    const { revision, project } = takeResult.parse(added.structuredContent).result.value;
    const take = project.takes[0];
    if (!take) throw new Error('Missing take');
    const request = {
      requestId: 'transcript:missing',
      expectedRevision: revision,
      takeId: take.id,
    };
    expect(
      (await client.callTool({ name: 'transcribe_take', arguments: request })).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId: request.requestId } }))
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
    expect(
      (
        await client.callTool({
          name: 'suggest_cuts',
          arguments: {
            requestId: 'cuts:missing',
            takeId: take.id,
            expectedRevision: revision,
            firstWord: 0,
            lastWord: 0,
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: false, error: { code: 'NOT_FOUND' } } });
  } finally {
    await client.close();
    await desktop.close();
  }
});

test('transcribes the public sample through real MCP and reads stable word pages', async () => {
  test.skip(
    process.env.PREZI_TEST_WHISPER !== '1',
    'Requires the local verified Whisper installation',
  );
  const profile = test.info().outputPath('public-profile');
  const path = resolve('.scratch/stack-1/transcription/source/samples/jfk.wav');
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
    const added = await client.callTool({
      name: 'import_take',
      arguments: { path, expectedRevision: 0, requestId: 'public-take' },
    });
    const { revision, project } = takeResult.parse(added.structuredContent).result.value;
    const take = project.takes[0];
    if (!take) throw new Error('Missing take');
    const requestId = 'transcript:public';
    expect(
      (
        await client.callTool({
          name: 'transcribe_take',
          arguments: { requestId, expectedRevision: revision, takeId: take.id },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId: requestId } }))
            .structuredContent,
        { timeout: 15000 },
      )
      .toMatchObject({
        result: { ok: true, value: { state: 'complete', revision: revision + 1 } },
      });
    const first = await client.callTool({
      name: 'read_transcript',
      arguments: { takeId: take.id, offset: 0, count: 2 },
    });
    const second = await client.callTool({
      name: 'read_transcript',
      arguments: { takeId: take.id, offset: 2, count: 1 },
    });
    expect(first.structuredContent).toMatchObject({
      result: {
        ok: true,
        value: {
          words: [
            { position: 0, text: 'And' },
            { position: 1, text: 'so' },
          ],
        },
      },
    });
    expect(second.structuredContent).toMatchObject({
      result: { ok: true, value: { words: [{ position: 2, text: 'my' }] } },
    });
    const cutId = 'cuts:public';
    expect(
      (
        await client.callTool({
          name: 'suggest_cuts',
          arguments: {
            requestId: cutId,
            expectedRevision: revision + 1,
            takeId: take.id,
            firstWord: 0,
            lastWord: 2,
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId: cutId } }))
            .structuredContent,
      )
      .toMatchObject({
        result: {
          ok: true,
          value: {
            state: 'complete',
            revision: revision + 1,
            suggestion: { takeId: take.id, firstWord: 0, lastWord: 2 },
          },
        },
      });
    expect(
      (await client.callTool({ name: 'read_project', arguments: {} })).structuredContent,
    ).toMatchObject({ result: { ok: true, value: { revision: revision + 1 } } });
  } finally {
    await client.close();
    await desktop.close();
  }
});
