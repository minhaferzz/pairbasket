import { describe, expect, it } from 'vitest';

import { serverKeepsLinks } from '../src/lib/links';

describe('serverKeepsLinks', () => {
  it('is known only with a server that has said what it can do', () => {
    expect(serverKeepsLinks('local', null)).toBeNull();
    expect(serverKeepsLinks('server', null)).toBeNull();
    expect(serverKeepsLinks('server', [])).toBe(false);
    expect(serverKeepsLinks('server', ['externalIds'])).toBe(true);
  });
});
