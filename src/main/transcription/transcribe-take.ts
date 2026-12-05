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
import { pauseFilter, speechLengthMs, speechParts } from './speech-parts';
import { writeSpeechWav } from './speech-wav';
import { recordingWords } from './recording-words';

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
          const raw = join(directory, 'converted.raw');
          const wav = join(directory, 'speech.wav');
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
              '-af',
              pauseFilter,
              '-f',
              's16le',
              '-c:a',
              'pcm_s16le',
              raw,
            ],
            timeoutMs: 120000,
          });
          if (!converted.ok) return converted;
          const parts = speechParts(converted.value.stdout, take.durationMs);
          await writeSpeechWav(raw, parts, wav);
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
          // Whisper gives times in 10 ms steps, so the last word can end after the speech.
          const words = parseWhisperOutput(
            await readFile(json, 'utf8'),
            speechLengthMs(parts) + 10,
          );
          return words.ok ? { ok: true, value: recordingWords(words.value, parts) } : words;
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
