export interface SpeechPart {
  startMs: number;
  endMs: number;
  condensedMs: number;
}

export function speechParts(_metadata: string, durationMs: number): SpeechPart[] {
  return [{ startMs: 0, endMs: durationMs, condensedMs: 0 }];
}

export function speechLengthMs(_parts: readonly SpeechPart[]): number {
  return 0;
}
