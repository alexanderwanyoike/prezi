import { ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import type { ProjectOwner } from '../project/project-owner';
import type { VoicePresentationAudio } from './voice-presentation-audio';
import { readVoiceTimeline } from './read-voice-timeline';
import { voicePlaybackRequestSchema } from '../../shared/voice-playback';
import { failure } from '../../shared/result';

export function registerVoicePresentationIpc(
  window: BrowserWindow,
  owner: ProjectOwner,
  audio: VoicePresentationAudio,
): void {
  const trusted = (event: IpcMainInvokeEvent) =>
    event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
  ipcMain.handle('voice:timeline', (event, input: unknown) => {
    const parsed = voicePlaybackRequestSchema.safeParse(input);
    return trusted(event) && parsed.success
      ? readVoiceTimeline(owner, parsed.data.slideId, parsed.data.expectedRevision)
      : failure('INVALID_INPUT', 'Invalid voice timeline request.');
  });
  ipcMain.handle('voice:prepare', (event, input: unknown) => {
    const parsed = voicePlaybackRequestSchema.safeParse(input);
    return trusted(event) && parsed.success
      ? audio.prepare(parsed.data)
      : failure('INVALID_INPUT', 'Invalid voice playback request.');
  });
  ipcMain.handle('voice:cancelPreparation', async (event) => {
    if (!trusted(event)) return failure('INVALID_INPUT', 'Untrusted playback cancellation.');
    await audio.cancelPreparation();
    return { ok: true, value: true };
  });
  ipcMain.handle('voice:releasePlayback', async (event, input: unknown) => {
    const parsed = z.uuid().safeParse(input);
    if (!trusted(event) || !parsed.success)
      return failure('INVALID_INPUT', 'Invalid voice playback release request.');
    await audio.release(parsed.data);
    return { ok: true, value: true };
  });
}
