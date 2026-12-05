import type { SpeechPart } from './speech-parts';

export async function writeSpeechWav(
  _raw: string,
  _parts: readonly SpeechPart[],
  _wav: string,
): Promise<void> {
  return Promise.resolve();
}
