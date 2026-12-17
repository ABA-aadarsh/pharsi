/**
 * UUID v4 generation via expo-crypto (`randomUUID` verified in SDK 58).
 */
import { randomUUID } from 'expo-crypto';
import type { IdGenerator } from '@/platform/contracts';

export interface IdGeneratorOptions {
  readonly randomUuid?: () => string;
}

export function createIdGenerator(options: IdGeneratorOptions = {}): IdGenerator {
  const generate = options.randomUuid ?? randomUUID;
  return {
    newId: (): string => generate().toLowerCase(),
  };
}

export const systemIdGenerator: IdGenerator = createIdGenerator();
