import { utf8ByteLength, type LogFileIndex, type LogStorage } from '@/core/logger';

export class MemoryLogStorage implements LogStorage {
  readonly files = new Map<LogFileIndex, string>();
  readonly operations: string[] = [];
  failAppend = false;
  failRead = false;
  failRename = false;
  failDelete = false;
  failSize = false;
  failAppendAtCall: number | null = null;
  failReadIndex: LogFileIndex | null = null;
  appendCalls = 0;

  exists(file: LogFileIndex): Promise<boolean> {
    return Promise.resolve(this.files.has(file));
  }

  size(file: LogFileIndex): Promise<number> {
    if (this.failSize) return Promise.reject(new Error('size failed'));
    return Promise.resolve(utf8ByteLength(this.files.get(file) ?? ''));
  }

  append(file: LogFileIndex, text: string): Promise<void> {
    this.appendCalls += 1;
    if (this.failAppend || this.failAppendAtCall === this.appendCalls) {
      return Promise.reject(new Error('append failed'));
    }
    this.operations.push(`append:${String(file)}`);
    this.files.set(file, `${this.files.get(file) ?? ''}${text}`);
    return Promise.resolve();
  }

  read(file: LogFileIndex): Promise<string | null> {
    if (this.failRead || this.failReadIndex === file) {
      return Promise.reject(new Error('read failed'));
    }
    const content = this.files.get(file);
    return Promise.resolve(content === undefined ? null : content);
  }

  rename(from: LogFileIndex, to: LogFileIndex): Promise<void> {
    if (this.failRename) return Promise.reject(new Error('rename failed'));
    const content = this.files.get(from);
    if (content === undefined) return Promise.reject(new Error('missing source file'));
    this.operations.push(`rename:${String(from)}->${String(to)}`);
    this.files.delete(from);
    this.files.set(to, content);
    return Promise.resolve();
  }

  delete(file: LogFileIndex): Promise<void> {
    if (this.failDelete) return Promise.reject(new Error('delete failed'));
    this.operations.push(`delete:${String(file)}`);
    this.files.delete(file);
    return Promise.resolve();
  }
}

export function testUuid(value: number): string {
  const hex = (value % 0xffffffffffff).toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

export function makeIdGenerator(start = 1): () => string {
  let next = start;
  return () => {
    const value = next;
    next += 1;
    return testUuid(value);
  };
}

export interface TestClock {
  readonly now: () => Date;
  set(iso: string): void;
  advance(ms: number): void;
}

export function createTestClock(iso = '2026-12-17T15:30:00.000Z'): TestClock {
  let millis = new Date(iso).getTime();
  return {
    now: () => new Date(millis),
    set: (nextIso: string) => {
      millis = new Date(nextIso).getTime();
    },
    advance: (ms: number) => {
      millis += ms;
    },
  };
}
