import { _electron as electron, expect, test } from '@playwright/test';
import { rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { connectDesktopMcp } from './mcp-client';
import { fileCommand } from './file-command';

test('edits connected steps over MCP and reopens the moved project in Electron', async () => {
  const profile = test.info().outputPath('profile');
  const original = test.info().outputPath('connected.prezi');
  const moved = test.info().outputPath('moved.prezi');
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
    await desktop.evaluate(
      ({ dialog }, paths) => {
        Object.assign(dialog, {
          showSaveDialog: () => Promise.resolve({ canceled: false, filePath: paths.original }),
          showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [paths.moved] }),
          showMessageBox: () => Promise.resolve({ response: 1, checkboxChecked: false }),
        });
      },
      { original, moved },
    );
    const page = await desktop.firstWindow();
    await expect(page.getByRole('button', { name: 'Present', exact: true })).toBeVisible();
    const initial = await page.evaluate(() => window.prezi.snapshot());
    if (!initial.ok) throw new Error(initial.error.message);
    const slide = initial.value.project.slides[0];
    if (!slide) throw new Error('Missing opening slide');
    const jobId = 'install-connected-scene';
    const response = await client.callTool({
      name: 'compile_scene',
      arguments: {
        requestId: jobId,
        expectedRevision: initial.value.revision,
        slideId: slide.id,
        label: 'Install connected scene',
        candidate: {
          id: crypto.randomUUID(),
          name: 'Filter',
          fields: {},
          layers: [],
          source: {
            entry: 'Scene.tsx',
            files: { 'Scene.tsx': 'export default function Scene() { return <h1>Filter</h1>; }' },
          },
        },
        properties: {},
      },
    });
    expect(response.structuredContent).toMatchObject({ result: { ok: true } });
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId } })).structuredContent,
        { timeout: 15000 },
      )
      .toMatchObject({ result: { ok: true, value: { state: 'complete' } } });
    const steps = [
      { id: crypto.randomUUID(), name: 'Opening view', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
      {
        id: crypto.randomUUID(),
        name: 'Filter',
        camera: { x: 700, y: 0, zoom: 1.25 },
        moveMs: 1500,
      },
    ];
    const edited = await client.callTool({
      name: 'edit_project',
      arguments: {
        requestId: 'set-connected-steps',
        expectedRevision: initial.value.revision + 1,
        label: 'Set connected steps',
        operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
      },
    });
    expect(edited.structuredContent).toMatchObject({ result: { ok: true } });
    await fileCommand(page, 'save');
    await expect(page.getByText('Saved on this computer', { exact: true })).toBeVisible();
    await rename(original, moved);
    await fileCommand(page, 'newProject');
    await fileCommand(page, 'open');
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_slide', arguments: { slideId: slide.id } }))
            .structuredContent,
      )
      .toMatchObject({ result: { ok: true, value: { slide: { stage: { steps } } } } });
    const restored = await page.evaluate(() => window.prezi.snapshot());
    expect(restored).toMatchObject({ ok: true, value: { filePath: moved } });
  } finally {
    await client.close();
    await desktop.close();
  }
});
