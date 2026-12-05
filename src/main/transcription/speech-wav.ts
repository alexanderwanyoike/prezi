import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { SpeechPart } from './speech-parts';

const sampleRate = 16000;
const bytesPerMs = (sampleRate * 2) / 1000;
const headerBytes = 44;
const chunkBytes = 1024 * 1024;

function wavHeader(dataBytes: number): Buffer {
  const header = Buffer.alloc(headerBytes);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(headerBytes - 8 + dataBytes, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

async function copyRange(
  input: FileHandle,
  output: FileHandle,
  buffer: Buffer,
  position: number,
  end: number,
  written: number,
): Promise<number> {
  if (position >= end) return written;
  const { bytesRead } = await input.read(
    buffer,
    0,
    Math.min(buffer.length, end - position),
    position,
  );
  if (bytesRead === 0) return written;
  await output.write(buffer, 0, bytesRead, headerBytes + written);
  return copyRange(input, output, buffer, position + bytesRead, end, written + bytesRead);
}

export async function writeSpeechWav(
  raw: string,
  parts: readonly SpeechPart[],
  wav: string,
): Promise<void> {
  const input = await open(raw, 'r');
  const output = await open(wav, 'w');
  try {
    const buffer = Buffer.alloc(chunkBytes);
    const dataBytes = await parts.reduce<Promise<number>>(
      async (written, part) =>
        copyRange(
          input,
          output,
          buffer,
          part.startMs * bytesPerMs,
          part.endMs * bytesPerMs,
          await written,
        ),
      Promise.resolve(0),
    );
    await output.write(wavHeader(dataBytes), 0, headerBytes, 0);
  } finally {
    await input.close();
    await output.close();
  }
}
