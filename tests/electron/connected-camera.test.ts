import { expect, test } from '@playwright/test';
import { openConnectedScene } from './connected-scene';

const source = `import {Camera, Depth} from 'prezi';
import {AbsoluteFill} from 'remotion';
export default function Scene() {
  return <AbsoluteFill style={{background:'#14211e', color:'#edf2ec', fontSize:72}}>
    <Camera>
      <Depth factor={0.3}><div id="far" style={{position:'absolute',top:120,left:320,width:2800,height:800,borderTop:'4px solid #9bb9af',borderBottom:'4px solid #9bb9af'}}/></Depth>
      <div id="near" style={{position:'absolute',top:240,left:420,width:700,height:570,background:'#26483c',padding:48}}>Intake</div>
      <div id="second" style={{position:'absolute',top:240,left:1280,width:700,height:570,background:'#26483c',padding:48}}>Filter</div>
      <div id="third" style={{position:'absolute',top:240,left:2140,width:700,height:570,background:'#26483c',padding:48}}>Outlet</div>
    </Camera>
  </AbsoluteFill>;
}`;

test('pans between three places with depth and applies camera edits without recompiling', async () => {
  const steps = [
    { id: crypto.randomUUID(), name: 'Intake', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    { id: crypto.randomUUID(), name: 'Filter', camera: { x: 860, y: 0, zoom: 1.1 }, moveMs: 500 },
    { id: crypto.randomUUID(), name: 'Outlet', camera: { x: 1720, y: 0, zoom: 1 }, moveMs: 800 },
  ];
  const { page, client, slideId, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    source,
    steps,
  );
  try {
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    const stage = page.getByRole('region', { name: 'Presentation stage' });
    const scene = stage.frameLocator('iframe');
    const near = scene.locator('#near');
    const far = scene.locator('#far');
    const outlet = scene.locator('#third');
    const x = async (target: typeof near) =>
      target.evaluate((element) => element.getBoundingClientRect().x);
    await expect(stage).toHaveAttribute('data-busy', 'false');
    const initialNear = await x(near);
    const initialFar = await x(far);
    const iframe = await stage.locator('iframe').getAttribute('src');
    const before = await page.evaluate(() => window.prezi.snapshot());
    await page.keyboard.press('Space');
    await expect.poll(async () => await x(near)).toBeLessThan(initialNear - 300);
    expect(initialNear - (await x(near))).toBeGreaterThan(initialFar - (await x(far)));
    await page.keyboard.press('Space');
    const cameraX = async () =>
      near.evaluate((element) => {
        if (!element.parentElement) throw new Error('Missing camera');
        return new DOMMatrixReadOnly(getComputedStyle(element.parentElement).transform).e;
      });
    await expect.poll(cameraX).toBe(-1720);
    await page.screenshot({ path: test.info().outputPath('connected-camera.png') });
    const changed = steps.map((step, index) =>
      index === 2 ? { ...step, camera: { ...step.camera, x: 1450 } } : step,
    );
    const previousX = await x(outlet);
    expect(
      (
        await client.callTool({
          name: 'edit_project',
          arguments: {
            requestId: crypto.randomUUID(),
            expectedRevision: revision,
            label: 'Move the outlet camera',
            operations: [{ type: 'setStageSteps', slideId, steps: changed }],
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect.poll(async () => await x(outlet)).toBeGreaterThan(previousX + 80);
    await expect(stage.locator('iframe')).toHaveAttribute('src', iframe ?? '');
    const after = await page.evaluate(() => window.prezi.snapshot());
    if (!before.ok || !after.ok) throw new Error('Missing project state');
    expect(after.value.project.scenes).toEqual(before.value.project.scenes);
    await page.keyboard.press('Escape');
  } finally {
    await close();
  }
});
