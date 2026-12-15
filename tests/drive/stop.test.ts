import { describe, expect, it } from 'vitest';
import { stopExitCode } from '../../scripts/drive/server';

describe('stopExitCode', () => {
  it('is 0 when every server was stopped or nothing was running', () => {
    expect(stopExitCode([{ text: 'Stopped', left: false }, { text: 'Nothing is running', left: false }])).toBe(0);
  });

  it('is 1 when stop left a server running, such as one a run still uses', () => {
    expect(stopExitCode([{ text: 'Stopped', left: false }, { text: 'Run pid 9 is still using the empty server', left: true }])).toBe(1);
  });
});
