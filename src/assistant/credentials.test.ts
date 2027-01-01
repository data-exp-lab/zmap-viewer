import { describe, expect, it } from 'vitest';
import { keepModel, savedModel } from './credentials';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe('the model picked', () => {
  it('is remembered per endpoint', () => {
    const s = memory();
    keepModel('https://a/v1', 'gpt-4o', s);
    expect(savedModel('https://a/v1', s)).toBe('gpt-4o');
    expect(savedModel('https://b/v1', s)).toBe('');
    keepModel('https://a/v1', '', s);
    expect(s.m.size).toBe(0);
  });
});
