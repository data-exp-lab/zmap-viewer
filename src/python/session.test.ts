import { describe, expect, it } from 'vitest';
import { sessionScript } from './session';

describe('sessionScript', () => {
  it('writes each run as a percent-format cell, in order, marking ones that raised', () => {
    const at = new Date('2026-12-16T12:00:00Z');
    const text = sessionScript(
      [
        { code: 'a = get("x")\n\n', ok: true, at },
        { code: 'put("y", a.values * 2, like=a)', ok: false, at },
      ],
      'synthetic',
    );
    expect(text).toContain('# Dataset: synthetic');
    const cells = text.split('# %% ').slice(1);
    expect(cells).toEqual([
      '2026-12-16T12:00:00.000Z\na = get("x")\n\n',
      '2026-12-16T12:00:00.000Z  (raised an error)\nput("y", a.values * 2, like=a)\n',
    ]);
  });
});
