import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export async function locateMediaTool(command: string): Promise<Result<string>> {
  const name =
    process.platform === 'win32' && !command.toLowerCase().endsWith('.exe')
      ? `${command}.exe`
      : command;
  const candidates = isAbsolute(name)
    ? [name]
    : (process.env.PATH ?? '')
        .split(delimiter)
        .filter(Boolean)
        .map((directory) => join(directory, name));
  const usable = await Promise.all(
    candidates.map(async (path) => {
      try {
        await access(path, constants.X_OK);
        return path;
      } catch {
        return null;
      }
    }),
  );
  const found = usable.find((path) => path !== null);
  return found
    ? { ok: true, value: found }
    : failure('NOT_FOUND', `Media tool not found: ${command}`);
}
