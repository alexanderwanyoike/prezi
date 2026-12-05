import { useState } from 'react';
import { mediaFrame, mediaUrl } from '../../shared/media';
import type { MediaAsset } from '../../shared/media';
import { FrameEditor } from './FrameEditor';
import type { FrameEditing } from './FrameEditor';
import { SceneVideo } from './SceneVideo';

export function SceneMedia({
  media,
  snapshotId,
  active,
  autoplay,
  editing,
}: {
  media: MediaAsset;
  snapshotId?: string | undefined;
  active: boolean;
  autoplay: boolean;
  editing?: FrameEditing | undefined;
}): React.JSX.Element {
  const frame = mediaFrame(media);
  const [failed, setFailed] = useState(false);
  return (
    <FrameEditor frame={frame} editing={editing} label="media">
      {failed && (
        <p role="alert" style={{ fontSize: 28, padding: 30 }}>
          Could not display {media.name}. Locate a replacement in Media properties, or choose a
          supported image or video codec.
        </p>
      )}
      {!failed && media.kind === 'image' && (
        <img
          src={mediaUrl(media.id, snapshotId)}
          alt={media.name}
          draggable={false}
          style={{ width: '100%', height: '100%', objectFit: media.fit ?? 'contain' }}
          onError={() => {
            setFailed(true);
          }}
        />
      )}
      {!failed && media.kind === 'video' && (
        <SceneVideo
          snapshotId={snapshotId}
          media={media}
          active={active}
          autoplay={autoplay}
          failed={() => {
            setFailed(true);
          }}
        />
      )}
    </FrameEditor>
  );
}
