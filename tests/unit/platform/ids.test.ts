import { randomUUID } from 'expo-crypto';
import { createIdGenerator } from '@/platform/ids';

jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(),
}));

const mockRandomUuid = randomUUID as jest.MockedFunction<typeof randomUUID>;

describe('platform id generator', () => {
  beforeEach(() => {
    mockRandomUuid.mockReset();
  });

  it('uses expo-crypto randomUUID and normalizes to lowercase UUID v4', () => {
    mockRandomUuid.mockReturnValue('ABCDEF00-1234-4ABC-9DEF-1234567890AB');
    const generator = createIdGenerator();
    expect(generator.newId()).toBe('abcdef00-1234-4abc-9def-1234567890ab');
    expect(mockRandomUuid).toHaveBeenCalledTimes(1);
  });

  it('allows injecting a deterministic UUID source for tests', () => {
    const generator = createIdGenerator({
      randomUuid: () => '00000000-0000-4000-8000-000000000001',
    });
    expect(generator.newId()).toBe('00000000-0000-4000-8000-000000000001');
    expect(mockRandomUuid).not.toHaveBeenCalled();
  });
});
