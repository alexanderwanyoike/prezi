import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { useCurrentFrame } from 'remotion';
import { cameraAtFrame, depthTransform } from '../shared/presentation/camera';
import type { CameraPosition } from '../shared/presentation/camera';
import { useScene } from './context';

const cameraContext = createContext<CameraPosition | null>(null);

function matrix(x: number, y: number, scale: number): string {
  return `matrix(${String(scale)}, 0, 0, ${String(scale)}, ${String(x)}, ${String(y)})`;
}

const layerStyle = {
  position: 'absolute' as const,
  inset: 0,
  transformOrigin: '0 0',
};

export function Camera({ children }: { children?: ReactNode }): React.JSX.Element {
  const { state } = useScene();
  const frame = useCurrentFrame();
  const camera = cameraAtFrame(state.stage?.steps ?? [], state.stage?.clock.starts ?? [], frame);
  return (
    <cameraContext.Provider value={camera}>
      <div
        style={{
          ...layerStyle,
          transform: matrix(-camera.x * camera.zoom, -camera.y * camera.zoom, camera.zoom),
        }}
      >
        {children}
      </div>
    </cameraContext.Provider>
  );
}

export function Depth({
  factor,
  children,
}: {
  factor: number;
  children?: ReactNode;
}): React.JSX.Element {
  const camera = useContext(cameraContext);
  if (!camera) throw new Error('Depth requires a Camera parent.');
  const transform = depthTransform(camera, factor);
  return (
    <div style={{ ...layerStyle, transform: matrix(transform.x, transform.y, transform.scale) }}>
      {children}
    </div>
  );
}
