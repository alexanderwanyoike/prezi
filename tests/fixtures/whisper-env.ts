import { resolve } from 'node:path';

export function whisperTestEnvironment(): Record<string, string> {
  return process.env.PREZI_TEST_WHISPER === '1'
    ? {}
    : {
        PREZI_WHISPER_CLI: resolve('tests/fixtures/whisper/fixture-cli.sh'),
        PREZI_WHISPER_MODEL: resolve('tests/fixtures/whisper/jfk.json'),
      };
}
