import { expect } from '@playwright/test';
import type { Client } from '@modelcontextprotocol/client';
import { z } from 'zod';

export async function waitForVoiceJob(
  client: Client,
  jobId: string,
  timeout = 15000,
): Promise<void> {
  await expect
    .poll(
      async () =>
        (await client.callTool({ name: 'read_job', arguments: { jobId } })).structuredContent,
      { timeout },
    )
    .toMatchObject({ result: { ok: true, value: { state: 'complete' } } });
}

const takeResult = z.object({
  result: z.object({
    ok: z.literal(true),
    value: z.object({
      revision: z.number(),
      project: z.object({ takes: z.array(z.object({ id: z.uuid() })) }),
    }),
  }),
});

export async function addTranscribedTake(client: Client, path: string, expectedRevision: number) {
  const imported = await client.callTool({
    name: 'import_take',
    arguments: { path, expectedRevision, requestId: crypto.randomUUID() },
  });
  const { value } = takeResult.parse(imported.structuredContent).result;
  const take = value.project.takes.at(-1);
  if (!take) throw new Error('Missing take');
  const jobId = `transcript:${crypto.randomUUID()}`;
  expect(
    (
      await client.callTool({
        name: 'transcribe_take',
        arguments: { requestId: jobId, expectedRevision: value.revision, takeId: take.id },
      })
    ).structuredContent,
  ).toMatchObject({ result: { ok: true } });
  await waitForVoiceJob(client, jobId);
  return { takeId: take.id, revision: value.revision + 1 };
}
