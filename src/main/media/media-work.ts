import type { RenderWork } from '../source/render-work';
import type { Result } from '../../shared/result';
import { runMediaTool } from './run-media-tool';
import type { MediaToolRequest, MediaToolOutput } from './run-media-tool';

export type MediaTool = (request: MediaToolRequest) => Promise<Result<MediaToolOutput>>;

export class MediaWork {
  constructor(private readonly work: RenderWork) {}

  run<T>(
    job: (tool: MediaTool) => Promise<Result<T>>,
    signal: AbortSignal,
    started?: () => void,
  ): Promise<Result<T>> {
    return this.work.run(() => job((request) => runMediaTool(request, signal)), signal, started);
  }
}
