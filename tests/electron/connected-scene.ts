import { _electron as electron, expect } from '@playwright/test';
import { resolve } from 'node:path';
import type { ConnectedStep } from '../../src/shared/connected-stage';
import { whisperTestEnvironment } from '../fixtures/whisper-env';
import { connectDesktopMcp } from './mcp-client';

export async function openConnectedScene(
  profile: string,
  source: string,
  steps: readonly ConnectedStep[],
) {
  const desktop = await electron.launch({
    args: [resolve('.'), `--user-data-dir=${profile}`],
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[0] !== 'ELECTRON_RUN_AS_NODE',
        ),
      ),
      ...whisperTestEnvironment(),
      PREZI_MCP_PORT: '0',
    },
  });
  const client = await connectDesktopMcp(profile);
  const close = async () => {
    await desktop.evaluate(({ dialog }) => {
      Object.assign(dialog, {
        showMessageBox: () => Promise.resolve({ response: 1, checkboxChecked: false }),
      });
    });
    await client.close();
    await desktop.close();
  };
  try {
    const page = await desktop.firstWindow();
    const initial = await page.evaluate(() => window.prezi.snapshot());
    if (!initial.ok) throw new Error(initial.error.message);
    const slide = initial.value.project.slides[0];
    if (!slide) throw new Error('Missing opening slide');
    const jobId = crypto.randomUUID();
    const candidate = {
      id: crypto.randomUUID(),
      name: 'Connected scene',
      fields: {},
      layers: [],
      source: { entry: 'Scene.tsx', files: { 'Scene.tsx': source } },
    };
    expect(
      (
        await client.callTool({
          name: 'compile_scene',
          arguments: {
            requestId: jobId,
            expectedRevision: initial.value.revision,
            slideId: slide.id,
            label: 'Install connected scene',
            candidate,
            properties: {},
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId } })).structuredContent,
        { timeout: 12_000 },
      )
      .toMatchObject({ result: { ok: true, value: { state: 'complete' } } });
    expect(
      (
        await client.callTool({
          name: 'edit_project',
          arguments: {
            requestId: crypto.randomUUID(),
            expectedRevision: initial.value.revision + 1,
            label: 'Set connected stages',
            operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    return {
      desktop,
      page,
      client,
      slideId: slide.id,
      candidate,
      revision: initial.value.revision + 2,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
