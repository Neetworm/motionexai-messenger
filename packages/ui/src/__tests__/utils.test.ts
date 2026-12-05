import { describe, expect, it } from 'vitest';
import { cn } from '../lib/utils';

describe('ui/cn', () => {
  it('merges conditional classes', () => {
    expect(cn('px-2', true && 'py-1', false && 'hidden')).toBe('px-2 py-1');
  });

  it('resolves conflicting tailwind classes', () => {
    expect(cn('px-2 px-4')).toBe('px-4');
  });

  it('handles undefined and null inputs', () => {
    expect(cn('a', undefined, null, 'b')).toBe('a b');
  });
});
