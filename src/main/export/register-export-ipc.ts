import { dialog, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { lstat } from 'node:fs/promises';
import { extname } from 'node:path';
import { z } from 'zod';
import { failure } from '../../shared/result';
import { voicePlaybackRequestSchema } from '../../shared/voice-playback';
import { readVoiceTimeline } from '../voice/read-voice-timeline';
import type { ProjectOwner } from '../project/project-owner';
import type { ExportJobs } from './export-jobs';

export function registerExportIpc(
  window: BrowserWindow,
  owner: ProjectOwner,
  jobs: ExportJobs,
): void {
  const trusted = (event: IpcMainInvokeEvent) =>
    event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
  let choosing = false;
  ipcMain.handle('export:latest', (event) =>
    trusted(event)
      ? { ok: true, value: jobs.latest() }
      : failure('INVALID_INPUT', 'Untrusted export request.'),
  );
  ipcMain.handle('export:cancel', (event, input: unknown) => {
    const id = z.string().startsWith('export:').max(100).safeParse(input);
    return trusted(event) && id.success
      ? jobs.cancel(id.data)
      : failure('INVALID_INPUT', 'Invalid export cancellation.');
  });
  ipcMain.handle('export:start', async (event, input: unknown) => {
    const parsed = voicePlaybackRequestSchema.safeParse(input);
    if (!trusted(event) || !parsed.success)
      return failure('INVALID_INPUT', 'Invalid export request.');
    if (choosing) return failure('CONFLICT', 'The save dialog is already open.');
    choosing = true;
    try {
      const timeline = await readVoiceTimeline(
        owner,
        parsed.data.slideId,
        parsed.data.expectedRevision,
      );
      if (!timeline.ok) return timeline;
      const problem = timeline.value.problems[0];
      if (problem) return failure('INVALID_INPUT', problem.message);
      const chosen = await dialog.showSaveDialog(window, {
        title: 'Export video',
        defaultPath: 'Presentation.mp4',
        filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
      });
      if (chosen.canceled || !chosen.filePath) return failure('CANCELLED', 'Export cancelled.');
      const path =
        extname(chosen.filePath).toLowerCase() === '.mp4'
          ? chosen.filePath
          : `${chosen.filePath}.mp4`;
      const info = await lstat(path).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      });
      if (info && !info.isFile()) return failure('INVALID_INPUT', 'Choose a regular MP4 file.');
      if (info) {
        const confirmed = await dialog.showMessageBox(window, {
          type: 'warning',
          title: 'Replace video?',
          message: 'A file already exists at this location.',
          detail: path,
          buttons: ['Cancel', 'Replace'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (confirmed.response !== 1) return failure('CANCELLED', 'Export cancelled.');
      }
      return jobs.submitOwner(
        { ...parsed.data, requestId: `export:${crypto.randomUUID()}`, path },
        info !== null,
      );
    } catch {
      return failure('IO_ERROR', 'Could not choose the MP4 file.');
    } finally {
      choosing = false;
    }
  });
}
