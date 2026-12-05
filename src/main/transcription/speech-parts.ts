export interface SpeechPart {
  startMs: number;
  endMs: number;
  condensedMs: number;
}

// Whisper places words badly next to long pauses, so it hears only the speech parts.
export const pauseFilter = 'silencedetect=n=-40dB:d=0.7,ametadata=mode=print:file=-';
const paddingMs = 150;
const shortestSpeechMs = 300;

export function speechLengthMs(parts: readonly SpeechPart[]): number {
  const last = parts.at(-1);
  return last ? last.condensedMs + last.endMs - last.startMs : 0;
}

function pauses(metadata: string, durationMs: number): [number, number][] {
  const found: [number, number][] = [];
  let start: number | undefined;
  [...metadata.matchAll(/lavfi\.silence_(start|end)=(-?\d+(?:\.\d+)?)/g)].forEach((match) => {
    const time = Math.min(durationMs, Math.max(0, Math.round(Number(match[2]) * 1000)));
    if (match[1] === 'start') start = time;
    else if (start !== undefined) {
      found.push([start, time]);
      start = undefined;
    }
  });
  if (start !== undefined) found.push([start, durationMs]);
  return found;
}

export function speechParts(metadata: string, durationMs: number): SpeechPart[] {
  const speech: [number, number][] = [];
  let cursor = 0;
  pauses(metadata, durationMs).forEach(([start, end]) => {
    if (start > cursor) speech.push([cursor, start]);
    cursor = Math.max(cursor, end);
  });
  if (cursor < durationMs) speech.push([cursor, durationMs]);
  const padded = speech
    .filter(([start, end]) => end - start >= shortestSpeechMs)
    .map(([start, end]): [number, number] => [
      Math.max(0, start - paddingMs),
      Math.min(durationMs, end + paddingMs),
    ]);
  if (padded.length === 0) return [{ startMs: 0, endMs: durationMs, condensedMs: 0 }];
  return padded.reduce<SpeechPart[]>((parts, [startMs, endMs]) => {
    const last = parts.at(-1);
    if (last && startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, endMs);
      return parts;
    }
    return [...parts, { startMs, endMs, condensedMs: last ? speechLengthMs(parts) : 0 }];
  }, []);
}
