import { constants } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { StoredAsset } from '../../shared/project-assets';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export interface FrozenAssets {
  id: string;
  path: (id: string) => string | undefined;
  dispose: () => Promise<void>;
}
interface AssetSnapshot {
  directory: string;
  paths: Map<string, string>;
}
export class SnapshotAssets {
  private readonly snapshots = new Map<string, AssetSnapshot>();

  path(snapshotId: string, id: string): string | undefined {
    return this.snapshots.get(snapshotId)?.paths.get(id);
  }

  async freeze(
    assets: StoredAsset[],
    sourceFor: (id: string) => string | undefined,
    signal: AbortSignal,
  ): Promise<Result<FrozenAssets>> {
    const id = crypto.randomUUID();
    let directory: string | undefined;
    let accepted = false;
    try {
      const target = await mkdtemp(join(tmpdir(), 'prezi-export-assets-'));
      directory = target;
      const paths = new Map<string, string>();
      const result = await assets.reduce<Promise<Result<void>>>(
        (previous, asset) =>
          previous.then(async (status) => {
            if (!status.ok) return status;
            if (signal.aborted) return failure('CANCELLED', 'Export snapshot cancelled.');
            if (!z.uuid().safeParse(asset.id).success || !/^[a-z0-9]+$/.test(asset.extension))
              return failure('INVALID_INPUT', 'Invalid project asset identity.');
            const source = sourceFor(asset.id);
            if (!source) return failure('NOT_FOUND', `Missing project asset: ${asset.name}`);
            const destination = join(target, `${asset.id}.${asset.extension}`);
            try {
              await copyFile(source, destination, constants.COPYFILE_FICLONE);
              paths.set(asset.id, destination);
              return { ok: true, value: undefined };
            } catch {
              return failure('IO_ERROR', `Could not freeze project asset: ${asset.name}`);
            }
          }),
        Promise.resolve({ ok: true, value: undefined }),
      );
      if (!result.ok) return result;
      if (signal.aborted) return failure('CANCELLED', 'Export snapshot cancelled.');
      this.snapshots.set(id, { directory: target, paths });
      accepted = true;
      return {
        ok: true,
        value: { id, path: (assetId) => this.path(id, assetId), dispose: () => this.release(id) },
      };
    } catch {
      return failure('IO_ERROR', 'Could not create the export asset snapshot.');
    } finally {
      if (directory && !accepted)
        await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async release(id: string): Promise<void> {
    const snapshot = this.snapshots.get(id);
    this.snapshots.delete(id);
    if (snapshot) await rm(snapshot.directory, { recursive: true, force: true });
  }

  async dispose(): Promise<void> {
    await Promise.allSettled([...this.snapshots.keys()].map((id) => this.release(id)));
  }
}
