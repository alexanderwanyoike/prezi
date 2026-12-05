import { useState } from 'react';
import type { CSSProperties } from 'react';
import { mediaUrl } from '../shared/media';
import { useScene } from './context';

export function ProjectImage({
  id,
  alt,
  style,
}: {
  id: string;
  alt?: string;
  style?: CSSProperties;
}): React.JSX.Element {
  const { state } = useScene();
  const image = state.images?.find((item) => item.id === id);
  const [failedId, setFailedId] = useState<string | null>(null);
  if (!image) throw new Error('The project image is not registered.');
  if (failedId === id) throw new Error(`Could not load project image: ${image.name}`);
  return (
    <img
      src={mediaUrl(image.id, state.assetSnapshotId)}
      alt={alt ?? image.name}
      style={style}
      onError={() => {
        setFailedId(id);
      }}
    />
  );
}
