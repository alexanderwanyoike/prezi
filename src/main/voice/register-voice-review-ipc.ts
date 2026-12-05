import { ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { voiceApprovalRequestSchema, voiceListenRequestSchema } from '../../shared/voice-review';
import { failure } from '../../shared/result';
import type { VoiceProposalJobs } from './voice-proposal-jobs';
import type { VoiceReviewAudio } from './voice-review-audio';

export function registerVoiceReviewIpc(
  window: BrowserWindow,
  jobs: VoiceProposalJobs,
  audio: VoiceReviewAudio,
): void {
  const trusted = (event: IpcMainInvokeEvent) =>
    event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
  ipcMain.handle('voice:list', (event) =>
    trusted(event)
      ? { ok: true, value: jobs.list() }
      : failure('INVALID_INPUT', 'Untrusted voice request.'),
  );
  ipcMain.handle('voice:listen', (event, input: unknown) => {
    const parsed = voiceListenRequestSchema.safeParse(input);
    return trusted(event) && parsed.success
      ? audio.listen(parsed.data)
      : failure('INVALID_INPUT', 'Invalid voice listening request.');
  });
  ipcMain.handle('voice:approve', (event, input: unknown) => {
    const parsed = voiceApprovalRequestSchema.safeParse(input);
    return trusted(event) && parsed.success
      ? audio.approve(parsed.data)
      : failure('INVALID_INPUT', 'Invalid voice approval request.');
  });
  ipcMain.handle('voice:reject', (event, input: unknown) => {
    const parsed = z.string().min(1).max(100).safeParse(input);
    if (!trusted(event) || !parsed.success)
      return failure('INVALID_INPUT', 'Invalid voice rejection request.');
    const result = jobs.cancel(parsed.data);
    return result.ok ? { ok: true, value: true } : result;
  });
  ipcMain.handle('voice:release', async (event, input: unknown) => {
    const parsed = z.uuid().safeParse(input);
    if (!trusted(event) || !parsed.success)
      return failure('INVALID_INPUT', 'Invalid audio release request.');
    await audio.release(parsed.data);
    return { ok: true, value: true };
  });
}
