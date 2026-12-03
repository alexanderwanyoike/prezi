import { useEffect, useState } from 'react';
import type { ExportJob } from '../shared/export';
import type { VoiceTimeline } from '../shared/presentation/voice-timeline';

interface Props {
  slideId: string;
  revision: number;
  connected: boolean;
  busy: boolean;
}

export function ExportPanel({
  slideId,
  revision,
  connected,
  busy,
}: Props): React.JSX.Element | null {
  const [job, setJob] = useState<ExportJob | null>(null);
  const [timeline, setTimeline] = useState<VoiceTimeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [notice, setNotice] = useState<{ jobId: string | null } | null>(null);
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      const result = await window.prezi.exportLatest();
      if (mounted && result.ok) setJob(result.value);
    };
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 400);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    let mounted = true;
    setTimeline(null);
    setError(null);
    if (connected)
      void window.prezi.voiceTimeline({ slideId, expectedRevision: revision }).then((result) => {
        if (!mounted) return;
        if (result.ok) setTimeline(result.value);
        else setError(result.error.message);
      });
    return () => {
      mounted = false;
    };
  }, [slideId, revision, connected]);
  const active = job?.state === 'queued' || job?.state === 'running';
  if (!connected && !job) return null;
  const start = async () => {
    setChoosing(true);
    setError(null);
    setNotice(null);
    try {
      const result = await window.prezi.startExport({ slideId, expectedRevision: revision });
      if (result.ok) setJob(result.value);
      else if (result.error.code === 'CANCELLED') setNotice({ jobId: job?.id ?? null });
      else setError(result.error.message);
    } finally {
      setChoosing(false);
    }
  };
  const cancel = async () => {
    if (!job) return;
    const result = await window.prezi.cancelExport(job.id);
    if (!result.ok) setError(result.error.message);
    else setJob(result.value);
  };
  let message: string | null = null;
  if (job?.state === 'queued') message = 'Export queued';
  if (job?.state === 'running') {
    message = 'Exporting video';
    if (job.totalFrames === 0) message = 'Preparing export';
    else if (job.frames === job.totalFrames) message = 'Checking MP4';
  }
  if (job?.state === 'complete') message = 'Video saved';
  if (job?.state === 'cancelled') message = 'Export cancelled';
  if (job?.state === 'failed') message = job.error?.message ?? 'Export failed';
  const statusMessage = notice && notice.jobId === (job?.id ?? null) ? 'Export cancelled' : message;
  return (
    <section className="inspector-section" aria-label="Video export">
      <span className="eyebrow">VIDEO EXPORT</span>
      {connected && (
        <button
          type="button"
          disabled={
            busy ||
            choosing ||
            active ||
            !timeline ||
            timeline.problems.length > 0 ||
            timeline.frameCount === 0
          }
          onClick={() => {
            void start();
          }}
        >
          Export MP4
        </button>
      )}
      {connected &&
        timeline?.problems.map((problem) => (
          <p className="small" key={`${problem.code}:${problem.stepId ?? 'stage'}`}>
            {problem.message}
          </p>
        ))}
      {statusMessage && <p role="status">{statusMessage}</p>}
      {active && (
        <>
          <progress
            aria-label="Video export progress"
            max={Math.max(job.totalFrames, 1)}
            value={job.frames}
          />
          <span className="small muted">
            {job.frames} / {job.totalFrames} frames
          </span>
          <button
            type="button"
            onClick={() => {
              void cancel();
            }}
          >
            Cancel export
          </button>
        </>
      )}
      {job?.state === 'complete' && <p className="export-path">{job.path}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
