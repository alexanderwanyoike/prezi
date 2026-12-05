import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { writeSpeechWav } from './speech-wav';

test('writes only the speech parts of 16 kHz mono PCM into a WAV file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-speech-wav-'));
  try {
    const samples = Int16Array.from({ length: 1600 }, (_, index) => index);
    const raw = join(directory, 'take.raw');
    const wav = join(directory, 'speech.wav');
    await writeFile(raw, Buffer.from(samples.buffer));
    await writeSpeechWav(
      raw,
      [
        { startMs: 10, endMs: 30, condensedMs: 0 },
        { startMs: 60, endMs: 80, condensedMs: 20 },
      ],
      wav,
    );
    const output = await readFile(wav);
    expect(output.toString('ascii', 0, 4)).toBe('RIFF');
    expect(output.toString('ascii', 8, 16)).toBe('WAVEfmt ');
    expect(output.readUInt16LE(22)).toBe(1);
    expect(output.readUInt32LE(24)).toBe(16000);
    expect(output.readUInt16LE(34)).toBe(16);
    expect(output.toString('ascii', 36, 40)).toBe('data');
    expect(output.readUInt32LE(40)).toBe(1280);
    expect(output.readUInt32LE(4)).toBe(1316);
    const data = new Int16Array(output.buffer, output.byteOffset + 44, 640);
    expect([data[0], data[319], data[320], data[639]]).toEqual([160, 479, 960, 1279]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
