import { expect, test } from '@playwright/test';
import { rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { openConnectedScene } from './connected-scene';
import { fileCommand } from './file-command';
import { checkSceneMemory } from './scene-memory';

const importedSchema = z.object({
  result: z.object({
    ok: z.literal(true),
    value: z.object({
      revision: z.number(),
      project: z.object({ images: z.array(z.object({ id: z.uuid(), name: z.string() })) }),
    }),
  }),
});

test('shows two MCP project images before and after moving the saved presentation', async () => {
  test.setTimeout(45000);
  const steps = [
    { id: crypto.randomUUID(), name: 'Images', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
  ];
  const { desktop, page, client, slideId, candidate, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    'export default function Scene(){return null;}',
    steps,
  );
  try {
    const importImage = async (file: string, expectedRevision: number) => {
      const result = await client.callTool({
        name: 'import_image',
        arguments: {
          requestId: crypto.randomUUID(),
          expectedRevision,
          path: resolve('docs/screenshots', file),
          credit: { provenance: 'Prezi verification fixture' },
        },
      });
      expect(result.structuredContent).toMatchObject({ result: { ok: true } });
      return importedSchema.parse(result.structuredContent).result.value;
    };
    const first = await importImage('recording-title.png', revision);
    const second = await importImage('recording-workflow.png', first.revision);
    const ids = second.project.images.map(({ id }) => id);
    expect(ids).toHaveLength(2);
    const source = `import {ProjectImage} from 'prezi';
import {AbsoluteFill} from 'remotion';
export default function Scene(){
  return <AbsoluteFill style={{background:'#14211e',display:'flex',flexDirection:'row',alignItems:'center',justifyContent:'space-evenly'}}>
    <ProjectImage id=${JSON.stringify(ids[0])} alt="Title" style={{width:850,height:480,objectFit:'contain'}}/>
    <ProjectImage id=${JSON.stringify(ids[1])} alt="Workflow" style={{width:850,height:480,objectFit:'contain'}}/>
  </AbsoluteFill>;
}`;
    const jobId = crypto.randomUUID();
    expect(
      (
        await client.callTool({
          name: 'compile_scene',
          arguments: {
            requestId: jobId,
            expectedRevision: second.revision,
            slideId,
            label: 'Show project images',
            candidate: {
              ...candidate,
              source: { entry: 'Scene.tsx', files: { 'Scene.tsx': source } },
            },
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
    const present = async () => {
      await page.getByRole('button', { name: 'Present', exact: true }).click();
      const stage = page.getByRole('region', { name: 'Presentation stage' });
      const scene = stage.frameLocator('iframe');
      await expect(stage).toHaveAttribute('data-busy', 'false');
      await expect
        .poll(async () =>
          scene
            .locator('img')
            .evaluateAll(
              (images) =>
                images.filter(
                  (image) =>
                    image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
                ).length,
            ),
        )
        .toBe(2);
    };
    await present();
    await checkSceneMemory(desktop);
    await page.screenshot({ path: test.info().outputPath('project-images.png') });
    await page.keyboard.press('Escape');
    const original = test.info().outputPath('images.prezi');
    const moved = test.info().outputPath('moved.prezi');
    await desktop.evaluate(
      ({ dialog }, paths) => {
        Object.assign(dialog, {
          showSaveDialog: () => Promise.resolve({ canceled: false, filePath: paths.original }),
          showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [paths.moved] }),
        });
      },
      { original, moved },
    );
    await fileCommand(page, 'save');
    await expect(page.getByText('Saved on this computer', { exact: true })).toBeVisible();
    await rename(original, moved);
    await fileCommand(page, 'newProject');
    await fileCommand(page, 'open');
    await present();
    await page.keyboard.press('Escape');
    const reopened = await page.evaluate(() => window.prezi.snapshot());
    expect(reopened).toMatchObject({
      ok: true,
      value: {
        project: { images: ids.map((id) => ({ id, provenance: 'Prezi verification fixture' })) },
      },
    });
  } finally {
    await close();
  }
});
