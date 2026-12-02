import { Plus } from 'lucide-react';
import { voiceTakeLimit } from '../shared/voice-take';
import type { VoiceTake } from '../shared/voice-take';

export function VoiceTakes({
  takes,
  add,
  busy,
}: {
  takes: readonly VoiceTake[];
  add: () => void;
  busy: boolean;
}): React.JSX.Element {
  return (
    <section className="inspector-section" aria-label="Project voice takes">
      <span className="eyebrow">VOICE TAKES</span>
      <button type="button" onClick={add} disabled={busy || takes.length >= voiceTakeLimit}>
        <Plus size={14} />
        Add take
      </button>
      {takes.length === 0 ? (
        <p className="small muted">No voice takes</p>
      ) : (
        <ul className="voice-takes">
          {takes.map(({ id, name, extension, durationMs }) => (
            <li key={id}>
              <span className="voice-take-name" title={name}>
                {name}
              </span>
              <span className="small muted">
                {extension.toUpperCase()} · {(durationMs / 1000).toFixed(1)} s
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
