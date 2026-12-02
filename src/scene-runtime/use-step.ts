import { useCurrentFrame } from 'remotion';
import { useScene } from './context';

export function useStep(stepId: string): number | null {
  const frame = useCurrentFrame();
  const { state } = useScene();
  const start = state.stage?.clock.starts.find((item) => item.stepId === stepId);
  return start && start.frame <= frame ? frame - start.frame : null;
}
