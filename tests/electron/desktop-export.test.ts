import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { access, readFile, readdir, writeFile } from 'node:fs/promises';
import { openConnectedScene } from './connected-scene';
import { addTranscribedTake, waitForVoiceJob } from './voice-fixtures';

test('starts, cancels and confirms video exports in the real desktop', async () => {
  test.skip(process.env.PREZI_TEST_WHISPER !== '1', 'Requires local Whisper installation');
  test.setTimeout(120000);
  const opening = crypto.randomUUID();
  const next = crypto.randomUUID();
  const { desktop, client, page, slideId, revision, close } = await openConnectedScene(
    test.info().outputPath('profile'),
    `import {AbsoluteFill,useCurrentFrame} from 'remotion'; import {useStep} from 'prezi';
export default function Scene(){const next=useStep(${JSON.stringify(next)});return <AbsoluteFill style={{background:next===null?'#203232':'#294b3b',color:'white',fontSize:90,padding:100}}>Step {next===null?'one':'two'} / Frame {useCurrentFrame()}</AbsoluteFill>;}`,
    [
      { id: opening, name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
      { id: next, name: 'Second', camera: { x: 400, y: 0, zoom: 1 }, moveMs: 300 },
    ],
  );
  let closed = false;
  const exists = (path: string) =>
    access(path)
      .then(() => true)
      .catch(() => false);
  try {
    await desktop.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setAudioMuted(true);
    });
    const start = page.getByRole('button', { name: 'Export MP4', exact: true });
    const cancel = page.getByRole('button', { name: 'Cancel export', exact: true });
    await expect(start).toBeDisabled();
    const take = await addTranscribedTake(
      client,
      resolve('.scratch/stack-1/transcription/source/samples/jfk.wav'),
      revision,
    );
    const phrase = {
      id: crypto.randomUUID(),
      takeId: take.takeId,
      firstWord: 0,
      lastWord: 20,
      startMs: 0,
      endMs: 10000,
    };
    const proposal = 'proposal:desktop-export';
    expect(
      (
        await client.callTool({
          name: 'propose_voice_track',
          arguments: {
            requestId: proposal,
            expectedRevision: take.revision,
            slideId,
            phrases: [phrase],
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await waitForVoiceJob(client, proposal);
    await page.getByRole('button', { name: 'Play proposal', exact: true }).click();
    await page.getByRole('button', { name: 'Approve voice track' }).click();
    let current = take.revision + 1;
    await expect
      .poll(() => page.evaluate(() => window.prezi.snapshot()))
      .toMatchObject({ ok: true, value: { revision: current } });
    await expect(start).toBeDisabled();
    await expect(page.getByRole('region', { name: 'Video export' })).toContainText('link');
    expect(
      (
        await client.callTool({
          name: 'edit_project',
          arguments: {
            requestId: crypto.randomUUID(),
            expectedRevision: current,
            label: 'Set voice link',
            operations: [
              {
                type: 'setStageLinks',
                slideId,
                links: [{ stepId: next, phraseId: phrase.id, wordPosition: 5 }],
              },
            ],
          },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    current += 1;
    await expect(start).toBeEnabled();
    await desktop.evaluate(({ dialog }) => {
      Object.assign(dialog, {
        showSaveDialog: () => Promise.resolve({ canceled: true, filePath: '' }),
      });
    });
    await start.click();
    await expect(page.getByText('Export cancelled', { exact: true })).toBeVisible();
    const cancelPath = test.info().outputPath('cancelled.mp4');
    await desktop.evaluate(({ dialog }, path) => {
      Object.assign(dialog, {
        showSaveDialog: () => Promise.resolve({ canceled: false, filePath: path }),
      });
    }, cancelPath);
    await start.click();
    await expect(page.getByRole('progressbar', { name: 'Video export progress' })).toBeVisible();
    await expect(page.getByText('Exporting video', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect
      .poll(async () =>
        Number(
          await page
            .getByRole('progressbar', { name: 'Video export progress' })
            .getAttribute('value'),
        ),
      )
      .toBeGreaterThan(0);
    await page.screenshot({ path: test.info().outputPath('export-progress.png') });
    await cancel.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Export cancelled', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    expect(await exists(cancelPath)).toBe(false);
    const agentPath = test.info().outputPath('agent-cancelled.mp4');
    const agentId = 'export:agent-cancel';
    expect(
      (
        await client.callTool({
          name: 'export_scene',
          arguments: { requestId: agentId, expectedRevision: current, slideId, path: agentPath },
        })
      ).structuredContent,
    ).toMatchObject({ result: { ok: true } });
    await expect(cancel).toBeVisible();
    await cancel.click();
    await expect
      .poll(
        async () =>
          (await client.callTool({ name: 'read_job', arguments: { jobId: agentId } }))
            .structuredContent,
      )
      .toMatchObject({ result: { ok: true, value: { state: 'cancelled' } } });
    expect(await exists(agentPath)).toBe(false);
    const output = test.info().outputPath('owner.mp4');
    await writeFile(output, 'Original');
    await desktop.evaluate(({ dialog }, path) => {
      Object.assign(dialog, {
        showSaveDialog: () => Promise.resolve({ canceled: false, filePath: path }),
      });
      Object.assign(dialog, {
        showMessageBox: () => Promise.resolve({ response: 0, checkboxChecked: false }),
      });
    }, output);
    await start.click();
    await expect(start).toBeEnabled();
    expect(await readFile(output, 'utf8')).toBe('Original');
    await desktop.evaluate(({ dialog }) => {
      Object.assign(dialog, {
        showMessageBox: () => Promise.resolve({ response: 1, checkboxChecked: false }),
      });
    });
    await start.focus();
    await page.keyboard.press('Enter');
    await expect(cancel).toBeVisible();
    await expect(page.getByText('Video saved', { exact: true })).toBeVisible({ timeout: 60000 });
    expect((await readFile(output)).subarray(4, 8).toString()).toBe('ftyp');
    await page.screenshot({ path: test.info().outputPath('export-complete.png') });
    const closingPath = test.info().outputPath('closed.mp4');
    await desktop.evaluate(({ dialog }, path) => {
      Object.assign(dialog, {
        showSaveDialog: () => Promise.resolve({ canceled: false, filePath: path }),
      });
    }, closingPath);
    await start.click();
    await expect(page.getByText('Exporting video', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await close();
    closed = true;
    expect(await exists(closingPath)).toBe(false);
    expect(
      (await readdir(test.info().outputPath())).filter((name) => name.startsWith('.prezi-export-')),
    ).toEqual([]);
  } finally {
    if (!closed) await close();
  }
});
