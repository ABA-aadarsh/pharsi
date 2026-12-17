import { err, isErr, isOk, ok } from '@/domain/result';

describe('Result helpers', () => {
  it('constructs success values and keeps readonly shape', () => {
    const result = ok(42);
    expect(result).toEqual({ ok: true, value: 42 });
    expect(isOk(result)).toBe(true);
    expect(isErr(result)).toBe(false);
  });

  it('constructs errors and narrows with guards', () => {
    const result = err('bad');
    expect(result).toEqual({ ok: false, error: 'bad' });
    expect(isOk(result)).toBe(false);
    expect(isErr(result)).toBe(true);
  });

  it('supports falsy and object payloads', () => {
    expect(ok(0)).toEqual({ ok: true, value: 0 });
    expect(ok(false)).toEqual({ ok: true, value: false });
    expect(err({ code: 'x' })).toEqual({ ok: false, error: { code: 'x' } });
  });
});
