import { openAsBlob } from 'node:fs';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { expect, test } from 'vitest';
import { ProjectOwner } from './project-owner';

function projectWithScene() {
  const owner = new ProjectOwner();
  const slide = owner.snapshot().project.slides[0];
  if (!slide) throw new Error('Missing opening slide');
  const code = 'export default function Scene() { return null; }';
  const installed = owner.installScene({
    requestId: 'install',
    expectedRevision: 0,
    label: 'Install a scene',
    slideId: slide.id,
    definition: {
      id: crypto.randomUUID(),
      name: 'Connected scene',
      source: { entry: 'Scene.tsx', files: { 'Scene.tsx': code } },
      code,
      fields: {},
      layers: [],
    },
    properties: {},
  });
  if (!installed.ok) throw new Error(installed.error.message);
  return { owner, slide };
}

function connectedSteps() {
  return [
    { id: crypto.randomUUID(), name: 'Opening view', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    { id: crypto.randomUUID(), name: 'Filter', camera: { x: 800, y: 0, zoom: 1.25 }, moveMs: 2000 },
  ];
}

async function manifest(path: string): Promise<unknown> {
  const zip = new ZipReader(new BlobReader(await openAsBlob(path)), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    const entry = entries.find((file) => file.filename === 'manifest.json');
    if (!entry || entry.directory) throw new Error('Missing archive manifest');
    const value: unknown = JSON.parse(await entry.getData(new TextWriter()));
    return value;
  } finally {
    await zip.close();
  }
}

test('keeps connected steps when a version 2 project moves to a new path', async () => {
  const { owner, slide } = projectWithScene();
  const reopened = new ProjectOwner();
  const directory = await mkdtemp(join(tmpdir(), 'prezi-connected-'));
  try {
    const steps = connectedSteps();
    const edited = owner.edit({
      requestId: 'steps',
      expectedRevision: 1,
      label: 'Set connected steps',
      operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
    });
    expect(edited).toMatchObject({ ok: true });
    const original = join(directory, 'original.prezi');
    const moved = join(directory, 'moved.prezi');
    expect(await owner.save(original)).toMatchObject({ ok: true });
    expect(await manifest(original)).toMatchObject({ format: 'prezi', version: 2 });
    await rename(original, moved);
    const opened = await reopened.open(moved, 0);
    expect(opened).toMatchObject({
      ok: true,
      value: { project: { slides: [{ stage: { steps } }] } },
    });
  } finally {
    await owner.dispose();
    await reopened.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('keeps version 1 for ordinary projects and refuses connected data in legacy JSON', async () => {
  const { owner, slide } = projectWithScene();
  const reopened = new ProjectOwner();
  const directory = await mkdtemp(join(tmpdir(), 'prezi-connected-legacy-'));
  try {
    const archive = join(directory, 'ordinary.prezi');
    const legacy = join(directory, 'connected.prezi.json');
    expect(await owner.save(archive)).toMatchObject({ ok: true });
    expect(await manifest(archive)).toMatchObject({ version: 1 });
    expect(await reopened.open(archive, 0)).toMatchObject({ ok: true });
    expect(
      owner.edit({
        requestId: 'add-stage',
        expectedRevision: 1,
        label: 'Set connected steps',
        operations: [{ type: 'setStageSteps', slideId: slide.id, steps: connectedSteps() }],
      }),
    ).toMatchObject({ ok: true });
    expect(await owner.save(legacy)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  } finally {
    await owner.dispose();
    await reopened.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('rejects invalid steps and stale edits, retries safely and records one Undo entry', async () => {
  const { owner, slide } = projectWithScene();
  try {
    const steps = connectedSteps();
    const first = steps[0];
    if (!first) throw new Error('Missing first step');
    const request = {
      requestId: 'add-stage',
      expectedRevision: 1,
      label: 'Set connected steps',
      operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
    };
    const before = owner.snapshot();
    const malformed = [
      [],
      [first, first],
      [{ ...first, moveMs: 1 }],
      [{ ...first, camera: { x: 0, y: 0, zoom: 0 } }],
      Array.from({ length: 101 }, () => ({ ...first, id: crypto.randomUUID() })),
    ];
    malformed.forEach((invalid) => {
      expect(
        owner.edit({
          ...request,
          operations: [{ ...request.operations[0], steps: invalid }],
        }),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    });
    expect(owner.snapshot()).toEqual(before);
    expect(owner.edit({ ...request, expectedRevision: 0 })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    const applied = owner.edit(request);
    expect(applied).toMatchObject({ ok: true, value: { revision: 2, undoLabel: request.label } });
    expect(owner.edit(request)).toEqual(applied);
    expect(owner.undo(2)).toMatchObject({ ok: true, value: { project: before.project } });
  } finally {
    await owner.dispose();
  }
});

test('stores optional hold times in version 2 archives and rejects invalid hold times', async () => {
  const { owner, slide } = projectWithScene();
  const reopened = new ProjectOwner();
  const directory = await mkdtemp(join(tmpdir(), 'prezi-step-hold-'));
  try {
    const steps = connectedSteps().map((step, index) =>
      index === 0 ? { ...step, holdMs: 5000 } : step,
    );
    const before = owner.snapshot();
    [-1, 3600001, 1.5].forEach((holdMs) => {
      expect(
        owner.edit({
          requestId: crypto.randomUUID(),
          expectedRevision: 1,
          label: 'Set hold time',
          operations: [
            {
              type: 'setStageSteps',
              slideId: slide.id,
              steps: steps.map((step) => ({ ...step, holdMs })),
            },
          ],
        }),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    });
    expect(owner.snapshot()).toEqual(before);
    expect(
      owner.edit({
        requestId: 'hold',
        expectedRevision: 1,
        label: 'Set hold time',
        operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
      }),
    ).toMatchObject({ ok: true, value: { project: { slides: [{ stage: { steps } }] } } });
    const archive = join(directory, 'hold.prezi');
    expect(await owner.save(archive)).toMatchObject({ ok: true });
    expect(await manifest(archive)).toMatchObject({ version: 2 });
    const opened = await reopened.open(archive, 0);
    expect(opened).toMatchObject({
      ok: true,
      value: { project: { slides: [{ stage: { steps } }] } },
    });
    if (!opened.ok) throw new Error(opened.error.message);
    expect(opened.value.project.slides[0]?.stage?.steps).toEqual(steps);
  } finally {
    await owner.dispose();
    await reopened.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('refuses a stage edit that exceeds the one-hour timeline and names the step', async () => {
  const { owner, slide } = projectWithScene();
  try {
    const before = owner.snapshot();
    const steps = connectedSteps().map((step, index) => ({
      ...step,
      holdMs: index === 0 ? 2000000 : 1700000,
    }));
    expect(
      owner.edit({
        requestId: 'long-stage',
        expectedRevision: 1,
        label: 'Set connected steps',
        operations: [{ type: 'setStageSteps', slideId: slide.id, steps }],
      }),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'Filter: the connected steps exceed a one-hour timeline.',
      },
    });
    expect(owner.snapshot()).toEqual(before);
    const valid = steps.map((step, index) => ({
      ...step,
      holdMs: index === 0 ? 2000000 : 1500000,
    }));
    expect(
      owner.edit({
        requestId: 'valid-stage',
        expectedRevision: 1,
        label: 'Set connected steps',
        operations: [{ type: 'setStageSteps', slideId: slide.id, steps: valid }],
      }),
    ).toMatchObject({ ok: true });
  } finally {
    await owner.dispose();
  }
});
