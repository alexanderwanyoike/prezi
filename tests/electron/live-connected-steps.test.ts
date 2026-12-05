import { expect, test } from '@playwright/test';
import { openConnectedScene } from './connected-scene';
import { checkSceneMemory } from './scene-memory';

test('plays connected steps without resetting the ongoing frame clock', async () => {
  const steps = [
    { id: crypto.randomUUID(), name: 'First', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    { id: crypto.randomUUID(), name: 'Second', camera: { x: 700, y: 0, zoom: 1 }, moveMs: 4000 },
    { id: crypto.randomUUID(), name: 'Third', camera: { x: 1400, y: 0, zoom: 1 }, moveMs: 1000 },
  ];
  const source = `import {useStep} from 'prezi';
export default function Scene() {
  return <div style={{background:'#14211e', color:'white', fontSize:60, padding:80}}>
    <h1>Connected playback</h1>
    <p>First: <span id="first">{useStep(${JSON.stringify(steps[0]?.id)}) ?? 'Pending'}</span></p>
    <p>Second: <span id="second">{useStep(${JSON.stringify(steps[1]?.id)}) ?? 'Pending'}</span></p>
    <p>Third: <span id="third">{useStep(${JSON.stringify(steps[2]?.id)}) ?? 'Pending'}</span></p>
  </div>;
}`;
  const { desktop, page, client, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    source,
    steps,
  );
  try {
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    const stage = page.getByRole('region', { name: 'Presentation stage' });
    const scene = stage.frameLocator('iframe');
    await expect(stage).toHaveAttribute('data-busy', 'false');
    await expect
      .poll(async () => Number(await scene.locator('#first').textContent()))
      .toBeGreaterThan(22);
    const before = Number(await scene.locator('#first').textContent());
    await page.keyboard.down('Space');
    await expect(scene.locator('#second')).not.toHaveText('Pending');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await expect(scene.locator('#third')).toHaveText('Pending');
    expect(Number(await scene.locator('#first').textContent())).toBeGreaterThanOrEqual(before);
    expect(Number(await scene.locator('#second').textContent())).toBeLessThan(120);
    await expect
      .poll(async () => Number(await scene.locator('#second').textContent()), { timeout: 10000 })
      .toBeGreaterThanOrEqual(150);
    await page.keyboard.press('Space');
    await expect(scene.locator('#third')).not.toHaveText('Pending');
    await expect
      .poll(
        async () => (await client.callTool({ name: 'read_view', arguments: {} })).structuredContent,
      )
      .toMatchObject({
        result: { ok: true, value: { presentation: { stepId: steps[2]?.id } } },
      });
    await page.keyboard.press('ArrowLeft');
    await expect(scene.locator('#third')).toHaveText('Pending');
    await expect
      .poll(async () => Number(await scene.locator('#second').textContent()), { timeout: 10000 })
      .toBeGreaterThanOrEqual(150);
    const held = await scene.locator('#second').textContent();
    await page.waitForTimeout(250);
    expect(await scene.locator('#second').textContent()).toBe(held);
    await checkSceneMemory(desktop);
    await page.screenshot({ path: test.info().outputPath('connected-live.png') });
    await page.keyboard.press('Space');
    await expect(scene.locator('#third')).not.toHaveText('Pending');
    await page.keyboard.press('Escape');
    const current = await page.evaluate(() => window.prezi.snapshot());
    expect(current).toMatchObject({ ok: true, value: { revision } });
  } finally {
    await close();
  }
});
