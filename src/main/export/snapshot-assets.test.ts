import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { SnapshotAssets } from './snapshot-assets';

test('freezes exact asset bytes independently of later source changes and cleanup', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-snapshot-test-'));
  const registry = new SnapshotAssets();
  const id = crypto.randomUUID();
  const path = join(directory, 'image.png');
  await writeFile(path, 'Original');
  try {
    const result = await registry.freeze(
      [{ id, name: 'Image', extension: 'png' }],
      () => path,
      new AbortController().signal,
    );
    if (!result.ok) throw new Error(result.error.message);
    const frozen = registry.path(result.value.id, id);
    if (!frozen) throw new Error('Missing asset snapshot');
    await writeFile(path, 'Changed');
    await rm(path);
    expect(await readFile(frozen, 'utf8')).toBe('Original');
    expect(registry.path(crypto.randomUUID(), id)).toBeUndefined();
    await result.value.dispose();
    expect(registry.path(result.value.id, id)).toBeUndefined();
    await expect(readFile(frozen)).rejects.toThrow();
    expect(
      await registry.freeze(
        [{ id, name: 'Image', extension: 'png' }],
        () => path,
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false });
  } finally {
    await registry.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
