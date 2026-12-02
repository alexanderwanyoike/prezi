import { useEffect, useState } from 'react';
import type { VoiceProposalJob } from '../shared/voice-proposal';
import type { VoicePhrase } from '../shared/voice-phrase';
import { VoiceReviewControls } from './VoiceReviewControls';

export function VoiceReviewPanel({
  slideId,
  revision,
  phrases,
  busy,
}: {
  slideId: string;
  revision: number;
  phrases: readonly VoicePhrase[] | undefined;
  busy: boolean;
}): React.JSX.Element | null {
  const [proposals, setProposals] = useState<VoiceProposalJob[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      const result = await window.prezi.voiceProposals();
      if (mounted && result.ok) setProposals(result.value);
    };
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 300);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);
  const options = proposals
    .filter(
      (proposal) =>
        proposal.slideId === slideId && !['approved', 'cancelled'].includes(proposal.state),
    )
    .reverse();
  const selected = options.find(({ id }) => id === selectedId) ?? options[0];
  if (!selected) return null;
  const duration = phrases?.reduce((sum, phrase) => sum + phrase.endMs - phrase.startMs, 0) ?? null;
  return (
    <section className="inspector-section" aria-label="Voice review">
      <span className="eyebrow">VOICE REVIEW</span>
      {options.length > 1 && (
        <label>
          Proposal
          <select
            value={selected.id}
            onChange={(event) => {
              setSelectedId(event.target.value);
            }}
          >
            {options.map((proposal, index) => (
              <option key={proposal.id} value={proposal.id}>
                Proposal {options.length - index}
              </option>
            ))}
          </select>
        </label>
      )}
      <VoiceReviewControls
        key={`${selected.id}:${selected.state}`}
        proposal={selected}
        revision={revision}
        currentDuration={duration}
        busy={busy}
      />
    </section>
  );
}
