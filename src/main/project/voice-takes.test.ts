import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { mkdtemp, readFile, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { voiceByteLimit, voiceDurationLimit, voiceTakeLimit } from '../../shared/voice-take';
import { projectSchema } from '../../shared/project';
import { ProjectOwner } from './project-owner';

function recording(): Buffer {
  const bytes = Buffer.alloc(44 + 32000);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(32000, 40);
  return bytes;
}

test('imports two unmodified takes, retries, undoes and reopens a moved archive', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-takes-'));
  const owner = new ProjectOwner();
  const reopened = new ProjectOwner();
  try {
    const firstPath = join(directory, 'First.wav');
    const secondPath = join(directory, 'Second.wav');
    const original = recording();
    await writeFile(firstPath, original);
    await writeFile(secondPath, original);
    const first = await owner.importTake(firstPath, 0, 'first');
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true, value: { revision: 1 } });
    expect(await owner.importTake(firstPath, 0, 'first')).toEqual(first);
    expect(await owner.importTake(secondPath, 0, 'stale')).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(await owner.importTake(secondPath, 1, 'second')).toMatchObject({ ok: true });
    const { takes } = owner.snapshot().project;
    expect(takes).toMatchObject([
      { name: 'First.wav', extension: 'wav', durationMs: 1000 },
      { name: 'Second.wav', extension: 'wav', durationMs: 1000 },
    ]);
    expect(owner.undo(2)).toMatchObject({ ok: true, value: { project: { takes: [takes?.[0]] } } });
    expect(owner.redo(3)).toMatchObject({ ok: true });
    const saved = join(directory, 'saved.prezi');
    const moved = join(directory, 'moved.prezi');
    expect(await owner.save(saved)).toMatchObject({ ok: true });
    await rename(saved, moved);
    await rm(firstPath);
    await rm(secondPath);
    expect(await reopened.open(moved, 0)).toMatchObject({
      ok: true,
      value: { project: { takes } },
    });
    await Promise.all(
      (takes ?? []).map(async ({ id }) => {
        const path = reopened.mediaPath(id);
        if (!path) throw new Error('Missing take');
        expect(await readFile(path)).toEqual(original);
      }),
    );
  } finally {
    await owner.dispose();
    await reopened.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);

test('rejects missing, unsupported, damaged and oversized recordings without edits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-invalid-takes-'));
  const owner = new ProjectOwner();
  try {
    const wrong = join(directory, 'wrong.png');
    const damaged = join(directory, 'damaged.wav');
    const oversized = join(directory, 'oversized.wav');
    await writeFile(wrong, recording());
    await writeFile(damaged, 'Not audio');
    await writeFile(oversized, recording());
    await truncate(oversized, voiceByteLimit + 1);
    const invalid = [wrong, damaged, oversized, join(directory, 'missing.wav')];
    await invalid.reduce<Promise<void>>(
      (previous, path) =>
        previous.then(async () => {
          expect((await owner.importTake(path, 0)).ok).toBe(false);
        }),
      Promise.resolve(),
    );
    expect(owner.snapshot().revision).toBe(0);
    const valid = join(directory, 'valid.wav');
    await writeFile(valid, recording());
    const imported = await owner.importTake(valid, 0);
    expect(imported, JSON.stringify(imported)).toMatchObject({ ok: true });
    const take = owner.snapshot().project.takes?.[0];
    if (!take) throw new Error('Missing take registration');
    expect(
      owner.edit({
        requestId: 'forged',
        expectedRevision: 1,
        label: 'Invalid take',
        operations: [{ type: 'addTake', take: { ...take, id: crypto.randomUUID() } }],
      }),
    ).toMatchObject({ ok: false });
    const stored = owner.mediaPath(take.id);
    if (!stored) throw new Error('Missing take path');
    await rm(stored);
    expect(await owner.save(join(directory, 'missing.prezi'))).toMatchObject({ ok: false });
    expect(owner.snapshot().revision).toBe(1);
  } finally {
    await owner.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);

test('bounds recording count and length in the project schema', () => {
  const { project } = new ProjectOwner().snapshot();
  const take = {
    id: crypto.randomUUID(),
    name: 'Take.wav',
    extension: 'wav',
    durationMs: voiceDurationLimit,
  };
  const takes = Array.from({ length: voiceTakeLimit }, () => ({
    ...take,
    id: crypto.randomUUID(),
  }));
  expect(projectSchema.safeParse({ ...project, takes }).success).toBe(true);
  expect(projectSchema.safeParse({ ...project, takes: [...takes, take] }).success).toBe(false);
  expect(
    projectSchema.safeParse({
      ...project,
      takes: [{ ...take, durationMs: voiceDurationLimit + 1 }],
    }).success,
  ).toBe(false);
});

test('refuses to open an archive missing a registered recording', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-missing-take-'));
  const owner = new ProjectOwner();
  try {
    const path = join(directory, 'take.wav');
    await writeFile(path, recording());
    expect((await owner.importTake(path, 0)).ok).toBe(true);
    const before = owner.snapshot();
    const writer = new ZipWriter(new BlobWriter());
    await writer.add(
      'manifest.json',
      new TextReader(JSON.stringify({ format: 'prezi', version: 2, sceneVersion: 1 })),
    );
    await writer.add('project.json', new TextReader(JSON.stringify(before.project)));
    const archive = join(directory, 'missing.prezi');
    await writeFile(archive, Buffer.from(await (await writer.close()).arrayBuffer()));
    expect(await owner.open(archive, before.revision)).toMatchObject({ ok: false });
    expect(owner.snapshot()).toEqual(before);
  } finally {
    await owner.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
