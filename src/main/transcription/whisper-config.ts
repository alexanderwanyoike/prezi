import { homedir } from 'node:os';
import { join } from 'node:path';

export interface WhisperConfig {
  cli: string;
  model: string;
}

export function whisperConfig(): WhisperConfig {
  const directory = join(homedir(), '.local', 'share', 'prezi');
  return {
    cli:
      process.env.PREZI_WHISPER_CLI ??
      join(directory, 'tools', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'),
    model: process.env.PREZI_WHISPER_MODEL ?? join(directory, 'models', 'ggml-base.bin'),
  };
}
