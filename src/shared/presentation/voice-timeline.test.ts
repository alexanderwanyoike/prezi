import { expect, test } from 'vitest';
import { voiceTimeline, voicePreviewPlan } from './voice-timeline';
import type { TranscriptWord } from '../transcript';

const takeId = crypto.randomUUID();
const firstPhrase = crypto.randomUUID();
const secondPhrase = crypto.randomUUID();
const steps = [
  { id: crypto.randomUUID(), name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
  { id: crypto.randomUUID(), name: 'First', camera: { x: 200, y: 0, zoom: 1 }, moveMs: 200 },
  { id: crypto.randomUUID(), name: 'Second', camera: { x: 400, y: 0, zoom: 1 }, moveMs: 200 },
];
const words: TranscriptWord[] = [
  { position: 0, text: 'again', startMs: 100, endMs: 180 },
  { position: 1, text: 'again', startMs: 300, endMs: 380 },
  { position: 2, text: 'next', startMs: 500, endMs: 580 },
];
const phrases = [
  { id: firstPhrase, takeId, firstWord: 0, lastWord: 1, startMs: 0, endMs: 400 },
  { id: secondPhrase, takeId, firstWord: 1, lastWord: 2, startMs: 250, endMs: 650 },
];
const [opening, first, second] = steps;
if (!opening || !first || !second) throw new Error('Missing steps');
const firstLink = { stepId: first.id, phraseId: firstPhrase, wordPosition: 1, needsCheck: false };
const secondLink = {
  stepId: second.id,
  phraseId: secondPhrase,
  wordPosition: 1,
  needsCheck: false,
};
const links = [firstLink, secondLink];
const word = (id: string, position: number) => (id === takeId ? words[position] : undefined);

test('keeps reused spoken words separate and shifts later links when an earlier cut changes', () => {
  const initial = voiceTimeline({ steps, phrases, links }, word);
  expect(initial.problems).toEqual([]);
  expect(initial.starts).toEqual([
    { stepId: opening.id, startMs: 0, frame: 0 },
    { stepId: first.id, startMs: 300, frame: 9 },
    { stepId: second.id, startMs: 450, frame: 14 },
  ]);
  const changed = voiceTimeline(
    {
      steps,
      phrases: phrases.map((phrase) =>
        phrase.id === firstPhrase ? { ...phrase, endMs: 600 } : phrase,
      ),
      links,
    },
    word,
  );
  expect(changed.starts[2]).toEqual({ stepId: second.id, startMs: 650, frame: 20 });
  expect(changed.durationMs).toBe(1000);
  expect(voicePreviewPlan(changed, 700)).toMatchObject({
    ok: true,
    value: { stepId: second.id, frame: 21 },
  });
});

test('reports missing, cut, flagged and out-of-order links rather than guessing', () => {
  const missing = voiceTimeline({ steps, phrases, links: links.slice(0, 1) }, word);
  expect(missing.problems).toContainEqual(
    expect.objectContaining({ stepId: second.id, code: 'MISSING_LINK' }),
  );
  expect(voicePreviewPlan(missing, 400).ok).toBe(false);
  const cut = voiceTimeline(
    {
      steps,
      phrases: phrases.map((phrase) =>
        phrase.id === firstPhrase ? { ...phrase, endMs: 330 } : phrase,
      ),
      links,
    },
    word,
  );
  expect(cut.problems).toContainEqual(
    expect.objectContaining({ stepId: first.id, code: 'CUT_WORD' }),
  );
  const flagged = voiceTimeline(
    { steps, phrases, links: links.map((link) => ({ ...link, needsCheck: true })) },
    word,
  );
  expect(flagged.problems[0]?.code).toBe('NEEDS_CHECK');
  const wrongOrder = voiceTimeline(
    {
      steps,
      phrases,
      links: [
        { ...firstLink, phraseId: secondPhrase, wordPosition: 2 },
        { ...secondLink, phraseId: firstPhrase, wordPosition: 0 },
      ],
    },
    word,
  );
  expect(wrongOrder.problems).toContainEqual(
    expect.objectContaining({ stepId: second.id, code: 'STEP_ORDER' }),
  );
  const noWords = voiceTimeline({ steps, phrases, links }, () => undefined);
  expect(noWords.problems[0]?.code).toBe('MISSING_WORD');
});
