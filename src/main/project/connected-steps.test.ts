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
