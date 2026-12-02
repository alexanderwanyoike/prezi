import { _electron as electron, expect, test } from '@playwright/test';
import { rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { voiceRecording } from '../fixtures/voice-recording';
import { connectDesktopMcp } from './mcp-client';
import { fileCommand } from './file-command';

test('adds takes through the desktop and MCP and restores them from a moved archive', async () => {
  const profile = test.info().outputPath('profile');
  const first = test.info().outputPath('First.wav');
  const second = test.info().outputPath('Second.wav');
  const archive = test.info().outputPath('recording.prezi');
  const moved = test.info().outputPath('moved.prezi');
  await writeFile(first, voiceRecording());
  await writeFile(second, voiceRecording(1500));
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
    const page = await desktop.firstWindow();
    await desktop.evaluate(
      ({ dialog }, paths) => {
        Object.assign(dialog, {
          showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [paths.first] }),
          showSaveDialog: () => Promise.resolve({ canceled: false, filePath: paths.archive }),
        });
      },
      { first, archive },
    );
    await page.getByRole('button', { name: 'Add take' }).click({ timeout: 3000 });
    await expect(page.getByText('First.wav', { exact: true })).toBeVisible();
    const result = await client.callTool({
      name: 'import_take',
      arguments: { path: second, expectedRevision: 1, requestId: 'second' },
    });
    expect(result.structuredContent).toMatchObject({ result: { ok: true } });
    await expect(page.getByText('Second.wav', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('voice-takes.png') });
    await fileCommand(page, 'save');
    await expect(page.getByText('Saved on this computer', { exact: true })).toBeVisible();
    await rename(archive, moved);
    await desktop.evaluate(({ dialog }, path) => {
      Object.assign(dialog, {
        showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [path] }),
      });
    }, moved);
    await fileCommand(page, 'newProject');
    await fileCommand(page, 'open');
    await expect(page.getByText('Second.wav', { exact: true })).toBeVisible();
    await expect(page.getByText('First.wav', { exact: true })).toBeVisible();
  } finally {
    await client.close();
    await desktop.close();
  }
});
