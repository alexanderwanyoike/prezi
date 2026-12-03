import { useState } from 'react';
import { Play, Pause } from 'lucide-react';
import type { VoiceProposalJob } from '../shared/voice-proposal';
import { useVoicePlayback } from './useVoicePlayback';

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(2)} s`;

export function VoiceReviewControls({
  proposal,
  revision,
  currentDuration,
  busy,
}: {
  proposal: VoiceProposalJob;
  revision: number;
  currentDuration: number | null;
  busy: boolean;
}): React.JSX.Element {
  const playback = useVoicePlayback(proposal.id);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = proposal.state === 'complete' && proposal.revision === revision;
  const problem = error ?? playback.error;
  const disabled = !ready || busy || actionBusy || playback.busy;
  const approve = async () => {
    if (!playback.proposalAuditionId) return;
    setActionBusy(true);
    const result = await window.prezi.approveVoice({
      proposalId: proposal.id,
      auditionId: playback.proposalAuditionId,
      expectedRevision: revision,
    });
    if (!result.ok) setError(result.error.message);
    else playback.stop();
    setActionBusy(false);
  };
  const reject = async () => {
    setActionBusy(true);
    playback.stop();
    const result = await window.prezi.rejectVoice(proposal.id);
    if (!result.ok) setError(result.error.message);
    setActionBusy(false);
  };
  const isPlayingCurrent = playback.playing && playback.version === 'current';
  const isPlayingProposal = playback.playing && playback.version === 'proposed';
  return (
    <>
      <div className="voice-review-track">
        <span>Current</span>
        {currentDuration === null ? (
          <span className="small muted">No approved track</span>
        ) : (
          <>
            <span className="small muted">{seconds(currentDuration)}</span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                void playback.toggle('current');
              }}
            >
              {isPlayingCurrent ? <Pause size={14} /> : <Play size={14} />}
              {isPlayingCurrent ? 'Pause current' : 'Play current'}
            </button>
          </>
        )}
      </div>
      <div className="voice-review-track">
        <span>Proposal</span>
        <span className="small muted">
          {proposal.durationMs === undefined ? 'Preparing audio' : seconds(proposal.durationMs)}
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            void playback.toggle('proposed');
          }}
        >
          {isPlayingProposal ? <Pause size={14} /> : <Play size={14} />}
          {isPlayingProposal ? 'Pause proposal' : 'Play proposal'}
        </button>
      </div>
      {playback.version && (
        <div className="voice-review-position">
          <input
            type="range"
            aria-label="Voice playback position"
            min={0}
            max={playback.durationMs}
            step={10}
            value={Math.min(playback.positionMs, playback.durationMs)}
            onChange={(event) => {
              playback.seek(Number(event.target.value));
            }}
          />
          <span className="small muted">
            {seconds(playback.positionMs)} / {seconds(playback.durationMs)}
          </span>
        </div>
      )}
      {!ready && (
        <p role="status" className="small muted">
          {proposal.state === 'stale' || proposal.revision !== revision
            ? 'Out of date'
            : (proposal.error?.message ?? 'Preparing proposal')}
        </p>
      )}
      {proposal.linkProblems && proposal.linkProblems.length > 0 && (
        <div className="voice-link-problems" role="status">
          <span>Links to check</span>
          <ul>
            {proposal.linkProblems.map((item) => (
              <li key={`${item.stepId ?? 'track'}:${item.code}`}>{item.message}</li>
            ))}
          </ul>
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
      <div className="voice-review-actions">
        <button
          type="button"
          className="primary"
          disabled={disabled || !playback.proposalAuditionId}
          onClick={() => {
            void approve();
          }}
        >
          Approve voice track
        </button>
        <button
          type="button"
          disabled={busy || actionBusy}
          onClick={() => {
            void reject();
          }}
        >
          Reject proposal
        </button>
      </div>
    </>
  );
}
