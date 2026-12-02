import type { VoiceTake } from '../../shared/voice-take';

const demuxers: Record<VoiceTake['extension'], string> = {
  wav: 'wav',
  mp3: 'mp3',
  m4a: 'mov',
  aac: 'aac',
  flac: 'flac',
  ogg: 'ogg',
  opus: 'ogg',
  webm: 'matroska',
  '3gp': 'mov',
};
export function audioInputArgs(extension: VoiceTake['extension'], path: string): string[] {
  return ['-protocol_whitelist', 'file,pipe', '-f', demuxers[extension], '-i', path];
}
