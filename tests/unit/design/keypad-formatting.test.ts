import { displayFromRaw, amountFromRaw, keypadDisplay, type KeypadState } from '@/domain/keypad';

describe('keypad and display formatting snapshots', () => {
  it('matches display formatting snapshots for raw keypad states', () => {
    const cases = ['', '0', '0.', '0.5', '250', '125000', '125000.5', '125000.50'];
    expect(cases.map((raw) => displayFromRaw(raw))).toMatchInlineSnapshot(`
      [
        "Rs 0",
        "Rs 0",
        "Rs 0.",
        "Rs 0.5",
        "Rs 250",
        "Rs 1,25,000",
        "Rs 1,25,000.5",
        "Rs 1,25,000.50",
      ]
    `);
  });

  it('keeps keypadDisplay consistent with displayFromRaw', () => {
    const state: KeypadState = { raw: '125000.5' };
    expect(keypadDisplay(state)).toBe(displayFromRaw('125000.5'));
    expect(amountFromRaw('125000.5')).toBe(12_500_050);
    expect(amountFromRaw('')).toBeNull();
  });
});
