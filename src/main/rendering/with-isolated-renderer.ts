import { BrowserWindow } from 'electron';
import type { AppError, Result } from '../../shared/result';
import { failure } from '../../shared/result';
import { prepareSceneFrame } from '../scenes/register-runtime';

interface Options {
  deadline: number;
  frameRate: 30 | 60;
  width?: number;
  height?: number;
  zoomFactor?: number;
  inactivityMs?: number;
  useContentSize?: boolean;
  editorPid: number;
  cancelled: string;
  timeout: AppError;
  failed: AppError;
}

interface RenderControl {
  signal: AbortSignal;
  progress: () => void;
}

export async function withIsolatedRenderer<T>(
  signal: AbortSignal,
  options: Options,
  work: (window: BrowserWindow, control: RenderControl) => Promise<Result<T>>,
): Promise<Result<T>> {
  if (signal.aborted) return failure('CANCELLED', options.cancelled);
  const window = new BrowserWindow({
    show: false,
    width: options.width ?? 960,
    height: options.height ?? 540,
    useContentSize: options.useContentSize ?? false,
    ...(options.width && options.height ? { frame: false, enableLargerThanScreen: true } : {}),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      offscreen: true,
    },
  });
  window.webContents.setAudioMuted(true);
  window.webContents.setFrameRate(options.frameRate);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  let resolveStopped: (result: Result<T>) => void = () => undefined;
  const stopped = new Promise<Result<T>>((resolve) => {
    resolveStopped = resolve;
  });
  const controller = new AbortController();
  let inactivity: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    resolveStopped(
      signal.aborted
        ? failure('CANCELLED', options.cancelled)
        : { ok: false, error: options.timeout },
    );
    controller.abort();
    if (!window.isDestroyed()) {
      window.webContents.forcefullyCrashRenderer();
      window.destroy();
    }
  };
  const progress = (): void => {
    if (inactivity) clearTimeout(inactivity);
    if (options.inactivityMs !== undefined) inactivity = setTimeout(stop, options.inactivityMs);
  };
  progress();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, options.deadline);
  const run = async (): Promise<Result<T>> => {
    await window.loadURL(`prezi-scene://${crypto.randomUUID()}/index.html`);
    if (options.width && options.height) window.setContentSize(options.width, options.height);
    window.webContents.setZoomFactor(options.zoomFactor ?? 0.5);
    const prepared = await prepareSceneFrame(window.webContents.mainFrame, options.editorPid);
    if (!prepared.ok) return prepared;
    return work(window, { signal: controller.signal, progress });
  };
  try {
    return await Promise.race([run(), stopped]);
  } catch {
    return { ok: false, error: options.failed };
  } finally {
    clearTimeout(timer);
    if (inactivity) clearTimeout(inactivity);
    controller.abort();
    signal.removeEventListener('abort', stop);
    if (!window.isDestroyed()) window.destroy();
  }
}
