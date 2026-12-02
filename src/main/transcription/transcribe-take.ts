import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { VoiceTake } from '../../shared/voice-take';
import type { TranscriptWord } from '../../shared/transcript';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import type { MediaWork } from '../media/media-work';
import { locateMediaTool } from '../media/media-tool-path';
import { audioInputArgs } from '../media/audio-input';
import { whisperConfig } from './whisper-config';
import { parseWhisperOutput, whisperOutputLimit } from './whisper-output';

export class TranscribeTake {
  constructor(
    private readonly work: MediaWork,
    private readonly config = whisperConfig(),
  ) {}

  run(
    path: string,
    take: VoiceTake,
    signal: AbortSignal,
    started?: () => void,
  ): Promise<Result<TranscriptWord[]>> {
    return this.work.run(
      async (tool) => {
        if (!isAbsolute(this.config.cli) || !isAbsolute(this.config.model))
          return failure('INVALID_INPUT', 'Set absolute paths for Whisper and its base model.');
        const cli = await locateMediaTool(this.config.cli);
        if (!cli.ok) return cli;
        try {
          await access(this.config.model, constants.R_OK);
          if (!(await stat(this.config.model)).isFile())
            return failure('NOT_FOUND', 'The Whisper base model is missing.');
        } catch {
          return failure(
            'NOT_FOUND',
            'The Whisper base model is missing. Set PREZI_WHISPER_MODEL.',
          );
        }
        let directory: string | undefined;
        try {
          directory = await mkdtemp(join(tmpdir(), 'prezi-transcribe-'));
          const wav = join(directory, 'converted.wav');
          const prefix = join(directory, 'words');
          const converted = await tool({
            command: 'ffmpeg',
            args: [
              '-nostdin',
              '-v',
              'error',
              '-xerror',
              ...audioInputArgs(take.extension, path),
              '-map',
              '0:a:0',
              '-ac',
              '1',
              '-ar',
              '16000',
              '-c:a',
              'pcm_s16le',
              wav,
            ],
            timeoutMs: 120000,
          });
          if (!converted.ok) return converted;
          const transcribed = await tool({
            command: cli.value,
            args: [
              '--no-gpu',
              '--threads',
              '2',
              '--no-flash-attn',
              '--dtw',
              'base',
              '--model',
              this.config.model,
              '--language',
              'en',
              '--no-prints',
              '--output-json-full',
              '--output-file',
              prefix,
              wav,
            ],
            timeoutMs: 3600000,
          });
          if (!transcribed.ok) return transcribed;
          if (signal.aborted) return failure('CANCELLED', 'Transcription cancelled.');
          const json = `${prefix}.json`;
          if ((await stat(json)).size > whisperOutputLimit)
            return failure('INVALID_INPUT', 'Whisper output exceeds 16 MiB.');
          return parseWhisperOutput(await readFile(json, 'utf8'), take.durationMs);
        } catch {
          return failure('IO_ERROR', 'Whisper did not produce a readable transcript.');
        } finally {
          if (directory)
            await rm(directory, { recursive: true, force: true }).catch(() => undefined);
        }
      },
      signal,
      started,
    );
  }
}
