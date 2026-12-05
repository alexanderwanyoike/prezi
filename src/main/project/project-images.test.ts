import { mkdtemp, readFile, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { projectImageLimit } from '../../shared/project-image';
import { ProjectOwner } from './project-owner';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
);

test('retries shared image imports and preserves images and credits in a moved archive', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-images-'));
  const owner = new ProjectOwner();
  const reopened = new ProjectOwner();
  try {
    const image = join(directory, 'first.png');
    await writeFile(image, png);
    const credit = { provenance: 'Fixture', license: 'Test credit' };
    const [first, retry] = await Promise.all([
      owner.importImage(image, 0, 'first', credit),
      owner.importImage(image, 0, 'first', credit),
    ]);
    expect(first).toMatchObject({ ok: true, value: { revision: 1 } });
    expect(retry).toEqual(first);
    expect(await owner.importImage(image, 0, 'stale')).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(await owner.importImage(image, 1, 'second')).toMatchObject({
      ok: true,
      value: { revision: 2 },
    });
    const { images } = owner.snapshot().project;
    expect(images).toHaveLength(2);
    expect(owner.undo(2)).toMatchObject({
      ok: true,
      value: { project: { images: [images?.[0]] } },
    });
    expect(owner.redo(3)).toMatchObject({ ok: true });
    const archive = join(directory, 'images.prezi');
    const moved = join(directory, 'moved.prezi');
    expect(await owner.save(archive)).toMatchObject({ ok: true });
    await rename(archive, moved);
    await rm(image);
    expect(await reopened.open(moved, 0)).toMatchObject({
      ok: true,
      value: { project: { images } },
    });
    await Promise.all(
      (images ?? []).map(async ({ id }) => {
        const path = reopened.mediaPath(id);
        if (!path) throw new Error('Missing archived image');
        expect(await readFile(path)).toEqual(png);
      }),
    );
  } finally {
    await owner.dispose();
    await reopened.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('bounds shared image imports and rejects missing or unsupported files without a revision change', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-image-limits-'));
  const owner = new ProjectOwner();
  try {
    const missing = join(directory, 'missing.png');
    const wrong = join(directory, 'image.mp4');
    const large = join(directory, 'large.png');
    const valid = join(directory, 'valid.png');
    await writeFile(wrong, png);
    await writeFile(large, png);
    await truncate(large, 32 * 1024 * 1024 + 1);
    await writeFile(valid, png);
    expect((await owner.importImage(missing, 0, 'missing')).ok).toBe(false);
    expect((await owner.importImage(wrong, 0, 'wrong')).ok).toBe(false);
    expect((await owner.importImage(large, 0, 'large')).ok).toBe(false);
    expect(owner.snapshot().revision).toBe(0);
    await Array.from({ length: projectImageLimit }, (_, index) => index).reduce<Promise<void>>(
      (previous, index) =>
        previous.then(async () => {
          expect((await owner.importImage(valid, index, crypto.randomUUID())).ok).toBe(true);
        }),
      Promise.resolve(),
    );
    expect((await owner.importImage(valid, projectImageLimit, 'excess')).ok).toBe(false);
    expect(owner.snapshot().revision).toBe(projectImageLimit);
  } finally {
    await owner.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('only the image importer can create a shared image registration', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-image-registration-'));
  const owner = new ProjectOwner();
  try {
    const path = join(directory, 'image.png');
    await writeFile(path, png);
    const imported = await owner.importImage(path, 0, 'import');
    if (!imported.ok) throw Error(imported.error.message);
    const image = imported.value.project.images?.[0];
    if (!image) throw Error('Missing image');
    expect(owner.undo(1).ok).toBe(true);
    const before = owner.snapshot();
    expect(
      owner.edit({
        requestId: 'register',
        expectedRevision: before.revision,
        label: 'Register image',
        operations: [{ type: 'addImage', image }],
      }),
    ).toMatchObject({ ok: false });
    expect(owner.snapshot()).toEqual(before);
  } finally {
    await owner.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
