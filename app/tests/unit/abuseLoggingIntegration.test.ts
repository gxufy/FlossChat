import {
  readFileSync,
} from 'node:fs';

import {
  resolve,
} from 'node:path';

import {
  describe,
  expect,
  it,
} from 'vitest';

const root =
  process.cwd();

function source(
  relativePath: string,
): string {
  return readFileSync(
    resolve(
      root,
      relativePath,
    ),
    'utf8',
  );
}

describe('abuse-prevention logging integration', () => {
  it('hooks the shared server admission boundaries', () => {
    for (
      const file
      of [
        'src/lib/server/fixedProviderProxy.ts',
        'src/lib/server/viewerResourceControl.ts',
        'src/lib/server/ttsSecurity.ts',
        'src/lib/server/sharedSseAdmission.ts',
      ]
    ) {
      expect(
        source(file),
      ).toContain(
        'queueAbuseRateLimit',
      );
    }
  });

  it('hooks all four channel-search rate limits', () => {
    for (
      const file
      of [
        'src/api/twitch/channel-search.ts',
        'src/api/kick/channel-search.ts',
        'src/api/youtube/channel-search.ts',
        'src/api/tiktok/channel-search.ts',
      ]
    ) {
      expect(
        source(file),
      ).toContain(
        'queueAbuseRateLimit',
      );
    }
  });
});
