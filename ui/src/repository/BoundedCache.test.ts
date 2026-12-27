import { expect, it } from 'vitest';
import { BoundedCache } from './BoundedCache';

it('evicts the least recently used values by size and skips oversized entries', () => {
  const cache = new BoundedCache<string>(5, (text) => text.length);
  cache.set('a', '12');
  cache.set('b', '345');
  expect(cache.get('a')).toBe('12');
  cache.set('c', 'xxx');
  expect(cache.get('b')).toBeUndefined();
  expect(cache.get('a')).toBe('12');
  cache.set('c', 'too large');
  expect(cache.get('c')).toBeUndefined();
  cache.set('d', 'abc');
  expect(cache.get('a')).toBe('12');
  expect(cache.get('d')).toBe('abc');
});
