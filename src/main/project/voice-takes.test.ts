import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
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
    expect(first).toMatchObject({ ok: true, value: { revision: 1 } });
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
