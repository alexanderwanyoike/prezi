import { dialog, ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import type { ProjectOwner } from '../project/project-owner';
import { voiceExtensions } from '../../shared/voice-take';
import { failure } from '../../shared/result';

export function registerVoiceIpc(window: BrowserWindow, owner: ProjectOwner): void {
  ipcMain.handle('project:importTake', async (event) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
      return failure('INVALID_INPUT', 'Untrusted voice request.');
    const { revision } = owner.snapshot();
    try {
      const chosen = await dialog.showOpenDialog(window, {
        title: 'Add voice take',
        properties: ['openFile'],
        filters: [{ name: 'Audio recordings', extensions: [...voiceExtensions] }],
      });
      const path = chosen.filePaths[0];
      if (chosen.canceled || !path) return failure('CANCELLED', 'Audio selection was cancelled.');
      return await owner.importTake(path, revision);
    } catch {
      return failure('IO_ERROR', 'Could not open the audio file dialog.');
    }
  });
}
