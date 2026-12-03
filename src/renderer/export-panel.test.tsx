// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { ExportJob } from '../shared/export';
import { ExportPanel } from './ExportPanel';

test('starts export, shows a shared job progress and cancels it with the keyboard', async () => {
  const slideId = crypto.randomUUID();
  const queued: ExportJob = {
    id: 'export:owner',
    slideId,
    revision: 3,
    path: '/tmp/video.mp4',
    state: 'queued',
    frames: 0,
    totalFrames: 0,
  };
  let latest: ExportJob | null = null;
  const startExport = vi.fn(() => {
    latest = queued;
    return Promise.resolve({ ok: true, value: queued });
  });
  const cancelExport = vi.fn(() => {
    latest = { ...queued, state: 'cancelled' };
    return Promise.resolve({ ok: true, value: latest });
  });
  Object.defineProperty(window, 'prezi', {
    configurable: true,
    value: {
      voiceTimeline: () =>
        Promise.resolve({
          ok: true,
          value: { durationMs: 1000, frameCount: 30, starts: [], problems: [] },
        }),
      exportLatest: () => Promise.resolve({ ok: true, value: latest }),
      startExport,
      cancelExport,
    },
  });
  const user = userEvent.setup();
  const view = render(<ExportPanel slideId={slideId} revision={3} connected busy={false} />);
  try {
    const button = screen.getByRole('button', { name: 'Export MP4' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    button.focus();
    await user.keyboard('{Enter}');
    await screen.findByText('Export queued');
    expect(startExport).toHaveBeenCalledWith({ slideId, expectedRevision: 3 });
    latest = { ...queued, state: 'running', frames: 10, totalFrames: 30 };
    await screen.findByText('10 / 30 frames');
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '10');
    const cancel = screen.getByRole('button', { name: 'Cancel export' });
    cancel.focus();
    await user.keyboard('{Enter}');
    expect(cancelExport).toHaveBeenCalledWith(queued.id);
    await screen.findByText('Export cancelled');
  } finally {
    view.unmount();
    Reflect.deleteProperty(window, 'prezi');
  }
});

test('replaces a closed save dialog notice when a new agent export starts', async () => {
  const slideId = crypto.randomUUID();
  const running: ExportJob = {
    id: 'export:agent',
    slideId,
    revision: 0,
    path: '/tmp/agent.mp4',
    state: 'running',
    frames: 9,
    totalFrames: 30,
  };
  let latest: ExportJob | null = null;
  Object.defineProperty(window, 'prezi', {
    configurable: true,
    value: {
      voiceTimeline: () =>
        Promise.resolve({
          ok: true,
          value: { durationMs: 1000, frameCount: 30, starts: [], problems: [] },
        }),
      exportLatest: () => Promise.resolve({ ok: true, value: latest }),
      startExport: () =>
        Promise.resolve({ ok: false, error: { code: 'CANCELLED', message: 'Export cancelled.' } }),
    },
  });
  const view = render(<ExportPanel slideId={slideId} revision={0} connected busy={false} />);
  try {
    const button = screen.getByRole('button', { name: 'Export MP4' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await userEvent.click(button);
    await screen.findByText('Export cancelled');
    latest = running;
    await screen.findByText('Exporting video');
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '9');
  } finally {
    view.unmount();
    Reflect.deleteProperty(window, 'prezi');
  }
});
