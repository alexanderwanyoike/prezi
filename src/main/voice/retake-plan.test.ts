import { expect, test } from 'vitest';
import { retakePlan } from './retake-plan';
import type { TranscriptWord } from '../../shared/transcript';
import { voiceTimeline } from '../../shared/presentation/voice-timeline';
import { checkPhraseTimes } from './validate-phrases';

const oldTake = crypto.randomUUID();
const newTake = crypto.randomUUID();
const phraseId = crypto.randomUUID();
const laterId = crypto.randomUUID();
const words: TranscriptWord[] = [
  { position: 0, text: 'Before', startMs: 100, endMs: 200 },
  { position: 1, text: 'Only', startMs: 400, endMs: 500 },
  { position: 2, text: 'repeat', startMs: 600, endMs: 700 },
  { position: 3, text: 'repeat', startMs: 800, endMs: 900 },
  { position: 4, text: 'After', startMs: 1100, endMs: 1200 },
];
const replacementWords: TranscriptWord[] = [
  { position: 0, text: 'ONLY!', startMs: 150, endMs: 250 },
  { position: 1, text: 'repeat', startMs: 300, endMs: 400 },
  { position: 2, text: 'extra', startMs: 500, endMs: 600 },
  { position: 3, text: 'repeat', startMs: 700, endMs: 800 },
];
const steps = Array.from({ length: 6 }, (_, index) => ({
  id: crypto.randomUUID(),
  name: String(index),
  camera: { x: index * 100, y: 0, zoom: 1 },
  moveMs: 0,
}));
const phrases = [
  { id: phraseId, takeId: oldTake, firstWord: 0, lastWord: 4, startMs: 0, endMs: 1300 },
  { id: laterId, takeId: oldTake, firstWord: 4, lastWord: 4, startMs: 1000, endMs: 1300 },
];
const links = steps.slice(1).map(({ id }, index) => ({
  stepId: id,
  phraseId: index === 4 ? laterId : phraseId,
  wordPosition: [0, 1, 2, 4, 4][index] ?? 0,
  needsCheck: false,
}));
const stage = { steps, phrases, links };
const splitIds = { prefix: crypto.randomUUID(), suffix: crypto.randomUUID() };
const request = {
  phraseId,
  firstWord: 1,
  lastWord: 3,
  replacement: { takeId: newTake, firstWord: 0, lastWord: 3, startMs: 0, endMs: 900 },
};

test('replaces part of a phrase, matches unique words, flags repeated words and moves later time', () => {
  const proposed = retakePlan(stage, request, words, replacementWords, splitIds);
  if (!proposed.ok) throw new Error(proposed.error.message);
  expect(proposed.value.phrases).toEqual([
    { ...phrases[0], id: splitIds.prefix, lastWord: 0, endMs: 400 },
    { ...request.replacement, id: phraseId },
    { ...phrases[0], id: splitIds.suffix, firstWord: 4, startMs: 900 },
    phrases[1],
  ]);
  expect(proposed.value.links).toMatchObject([
    { phraseId: splitIds.prefix, wordPosition: 0, needsCheck: false },
    { phraseId, wordPosition: 0, needsCheck: false },
    { phraseId, needsCheck: true },
    { phraseId: splitIds.suffix, wordPosition: 4, needsCheck: false },
    { phraseId: laterId, wordPosition: 4, needsCheck: false },
  ]);
  const timeline = voiceTimeline(
    { ...stage, ...proposed.value },
    (takeId, position) => (takeId === oldTake ? words : replacementWords)[position],
  );
  expect(timeline.starts.at(-1)?.startMs).toBe(1800);
  expect(timeline.problems).toContainEqual(expect.objectContaining({ code: 'NEEDS_CHECK' }));
});

test('shorter retakes keep outside word identities and flag missing or ambiguous matches', () => {
  const proposed = retakePlan(
    stage,
    {
      ...request,
      replacement: { ...request.replacement, lastWord: 0, endMs: 300 },
    },
    words,
    replacementWords,
    splitIds,
  );
  if (!proposed.ok) throw new Error(proposed.error.message);
  const timeline = voiceTimeline(
    { ...stage, ...proposed.value },
    (takeId, position) => (takeId === oldTake ? words : replacementWords)[position],
  );
  expect(timeline.starts.at(-1)?.startMs).toBe(1200);
  expect(proposed.value.links[2]?.needsCheck).toBe(true);
  expect(proposed.value.links[4]).toEqual(links[4]);
  expect(
    retakePlan(stage, { ...request, firstWord: 5 }, words, replacementWords, splitIds),
  ).toMatchObject({ ok: false });
});

test('retakes a line between long pauses and keeps every resulting phrase valid', async () => {
  const paused = words.map((word) => {
    if (word.position === 0) return word;
    const offset = word.position === 4 ? 1200 : 600;
    return { ...word, startMs: word.startMs + offset, endMs: word.endMs + offset };
  });
  const pausedStage = {
    ...stage,
    phrases: phrases.map((phrase) => ({
      ...phrase,
      startMs: phrase.id === laterId ? phrase.startMs + 1200 : phrase.startMs,
      endMs: phrase.endMs + 1200,
    })),
  };
  const proposed = retakePlan(pausedStage, request, paused, replacementWords, splitIds);
  if (!proposed.ok) throw new Error(proposed.error.message);
  expect(proposed.value.phrases).toEqual([
    { ...pausedStage.phrases[0], id: splitIds.prefix, lastWord: 0, endMs: 700 },
    { ...request.replacement, id: phraseId },
    { ...pausedStage.phrases[0], id: splitIds.suffix, firstWord: 4, startMs: 1800 },
    pausedStage.phrases[1],
  ]);
  expect(proposed.value.links[0]).toMatchObject({ phraseId: splitIds.prefix, wordPosition: 0 });
  expect(proposed.value.links[3]).toMatchObject({ phraseId: splitIds.suffix, wordPosition: 4 });
  expect(proposed.value.links[4]).toEqual(links[4]);
  expect(
    await checkPhraseTimes(
      proposed.value.phrases,
      (id) => Promise.resolve({ ok: true, value: id === oldTake ? paused : replacementWords }),
      new AbortController().signal,
    ),
  ).toEqual({ ok: true, value: undefined });
});
