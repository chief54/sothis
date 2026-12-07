import { timingSafeEqual } from './timing-safe-equal';

describe('timingSafeEqual', () => {
  it('is true for identical strings', () => {
    expect(timingSafeEqual('shared-secret', 'shared-secret')).toBe(true);
  });

  it('is false for different strings of the same length', () => {
    expect(timingSafeEqual('shared-secretA', 'shared-secretB')).toBe(false);
  });

  it('is false for strings of different lengths', () => {
    expect(timingSafeEqual('short', 'a-lot-longer')).toBe(false);
  });

  it('is false against an empty string', () => {
    expect(timingSafeEqual('', 'shared-secret')).toBe(false);
    expect(timingSafeEqual('shared-secret', '')).toBe(false);
  });

  it('is true when both sides are empty', () => {
    expect(timingSafeEqual('', '')).toBe(true);
  });
});
