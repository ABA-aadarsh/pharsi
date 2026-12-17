/**
 * Minimal in-memory stand-in for the `expo-file-system` SDK 58 surface used by
 * `src/platform/file-store.ts`. Injected through `jest.mock` so tests exercise
 * the real adapter code with deterministic native semantics.
 */

type Entry =
  { readonly kind: 'file'; readonly content: Uint8Array } | { readonly kind: 'directory' };

const entries = new Map<string, Entry>();
const failures = new Map<string, { error: Error; once: boolean }>();
export const ops: string[] = [];

export function __reset(): void {
  entries.clear();
  failures.clear();
  ops.length = 0;
}

export function __failNext(operation: string, error: Error = new Error('native failure')): void {
  failures.set(operation, { error, once: true });
}

export function __failAlways(operation: string, error: Error = new Error('native failure')): void {
  failures.set(operation, { error, once: false });
}

export function __clearFailures(): void {
  failures.clear();
}

function takeFailure(operation: string): Error | null {
  const entry = failures.get(operation);
  if (entry === undefined) return null;
  if (entry.once) failures.delete(operation);
  return entry.error;
}

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function normalize(uri: string): string {
  return uri.replace(/\/+$/u, '');
}

function parentUri(uri: string): string | null {
  const normalized = normalize(uri);
  const slash = normalized.lastIndexOf('/');
  if (slash <= 'file://'.length - 1) return null;
  return normalized.slice(0, slash);
}

function ensureParents(uri: string): void {
  let parent = parentUri(uri);
  const chain: string[] = [];
  while (parent !== null && parent !== 'file:/' && parent !== 'file://') {
    chain.unshift(parent);
    parent = parentUri(parent);
  }
  for (const directory of chain) {
    if (!entries.has(directory)) entries.set(directory, { kind: 'directory' });
  }
}

function isWithinRoot(uri: string): void {
  const normalized = normalize(uri);
  if (!normalized.startsWith('file:///mock/')) {
    throw new Error(`Access outside mock roots: ${normalized}`);
  }
}

export class File {
  uri: string;

  constructor(...uris: (string | File | Directory)[]) {
    this.uri = uris.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  }

  get name(): string {
    const normalized = normalize(this.uri);
    return normalized.slice(normalized.lastIndexOf('/') + 1);
  }

  get exists(): boolean {
    return entries.get(normalize(this.uri))?.kind === 'file';
  }

  get size(): number {
    const entry = entries.get(normalize(this.uri));
    return entry?.kind === 'file' ? entry.content.length : 0;
  }

  info(): {
    exists: boolean;
    size: number;
    modificationTime: number;
    creationTime: number;
  } {
    ops.push('File.info');
    const failure = takeFailure('File.info');
    if (failure !== null) throw failure;
    const entry = entries.get(normalize(this.uri));
    return {
      exists: entry?.kind === 'file',
      size: entry?.kind === 'file' ? entry.content.length : 0,
      modificationTime: 1_700_000_000_000,
      creationTime: 1_700_000_000_000,
    };
  }

  text(): Promise<string> {
    ops.push('File.text');
    const failure = takeFailure('File.text');
    if (failure !== null) return Promise.reject(failure);
    try {
      isWithinRoot(this.uri);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('root check failed'));
    }
    const entry = entries.get(normalize(this.uri));
    if (entry?.kind !== 'file') return Promise.reject(new Error('file does not exist'));
    return Promise.resolve(decode(entry.content));
  }

  bytes(): Promise<Uint8Array> {
    ops.push('File.bytes');
    const failure = takeFailure('File.bytes');
    if (failure !== null) return Promise.reject(failure);
    try {
      isWithinRoot(this.uri);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('root check failed'));
    }
    const entry = entries.get(normalize(this.uri));
    if (entry?.kind !== 'file') return Promise.reject(new Error('file does not exist'));
    return Promise.resolve(new Uint8Array(entry.content));
  }

  write(
    content: string | Uint8Array | ArrayBuffer,
    writeOptions?: { readonly append?: boolean },
  ): Promise<void> {
    ops.push(writeOptions?.append === true ? 'File.write.append' : 'File.write');
    const failure = takeFailure('File.write');
    if (failure !== null) return Promise.reject(failure);
    isWithinRoot(this.uri);
    const addition =
      typeof content === 'string'
        ? encode(content)
        : content instanceof Uint8Array
          ? new Uint8Array(content)
          : new Uint8Array(content);
    const key = normalize(this.uri);
    const existingEntry = entries.get(key);
    if (writeOptions?.append === true && existingEntry?.kind === 'file') {
      const next = new Uint8Array(existingEntry.content.length + addition.length);
      next.set(existingEntry.content, 0);
      next.set(addition, existingEntry.content.length);
      entries.set(key, { kind: 'file', content: next });
      return Promise.resolve();
    }
    ensureParents(key);
    entries.set(key, { kind: 'file', content: addition });
    return Promise.resolve();
  }

  move(
    destination: File | Directory,
    moveOptions?: { readonly overwrite?: boolean },
  ): Promise<void> {
    ops.push('File.move');
    const failure = takeFailure('File.move');
    if (failure !== null) return Promise.reject(failure);
    isWithinRoot(this.uri);
    isWithinRoot(destination.uri);
    const fromKey = normalize(this.uri);
    const toKey = normalize(destination.uri);
    const source = entries.get(fromKey);
    if (source?.kind !== 'file') return Promise.reject(new Error('source file does not exist'));
    if (entries.has(toKey) && moveOptions?.overwrite !== true) {
      return Promise.reject(new Error('destination already exists'));
    }
    if (entries.has(toKey)) {
      const target = entries.get(toKey);
      if (target?.kind === 'directory') {
        return Promise.reject(new Error('destination is a directory'));
      }
    }
    entries.delete(fromKey);
    ensureParents(toKey);
    entries.set(toKey, source);
    this.uri = toKey;
    return Promise.resolve();
  }

  delete(): void {
    ops.push('File.delete');
    const failure = takeFailure('File.delete');
    if (failure !== null) throw failure;
    const key = normalize(this.uri);
    const entry = entries.get(key);
    if (entry === undefined) return;
    if (entry.kind !== 'file') throw new Error('path is a directory');
    entries.delete(key);
  }
}

export class Directory {
  uri: string;

  constructor(...uris: (string | File | Directory)[]) {
    this.uri = uris.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  }

  get name(): string {
    const normalized = normalize(this.uri);
    return normalized.slice(normalized.lastIndexOf('/') + 1);
  }

  get exists(): boolean {
    return entries.get(normalize(this.uri))?.kind === 'directory';
  }

  create(createOptions?: {
    readonly idempotent?: boolean;
    readonly intermediates?: boolean;
    readonly overwrite?: boolean;
  }): void {
    ops.push('Directory.create');
    const failure = takeFailure('Directory.create');
    if (failure !== null) throw failure;
    isWithinRoot(this.uri);
    const key = normalize(this.uri);
    const existing = entries.get(key);
    if (existing !== undefined) {
      if (createOptions?.idempotent === true && existing.kind === 'directory') return;
      if (createOptions?.overwrite === true) {
        entries.delete(key);
      } else {
        throw new Error('directory already exists');
      }
    }
    if (createOptions?.intermediates === true) {
      ensureParents(key);
    } else {
      const parent = parentUri(key);
      if (parent !== null && entries.get(parent)?.kind !== 'directory') {
        throw new Error('parent directory does not exist');
      }
    }
    entries.set(key, { kind: 'directory' });
  }

  info(): {
    exists: boolean;
    size: number;
    modificationTime: number;
    creationTime: number;
    files: string[];
  } {
    ops.push('Directory.info');
    const failure = takeFailure('Directory.info');
    if (failure !== null) throw failure;
    const key = normalize(this.uri);
    const entry = entries.get(key);
    if (entry?.kind !== 'directory') {
      return { exists: false, size: 0, modificationTime: 0, creationTime: 0, files: [] };
    }
    return {
      exists: true,
      size: 0,
      modificationTime: 1_700_000_000_000,
      creationTime: 1_700_000_000_000,
      files: [],
    };
  }

  list(): (File | Directory)[] {
    ops.push('Directory.list');
    const failure = takeFailure('Directory.list');
    if (failure !== null) throw failure;
    const key = normalize(this.uri);
    if (entries.get(key)?.kind !== 'directory') throw new Error('directory does not exist');
    const prefix = `${key}/`;
    const result: (File | Directory)[] = [];
    for (const [entryKey, entry] of entries) {
      if (!entryKey.startsWith(prefix)) continue;
      const remainder = entryKey.slice(prefix.length);
      if (remainder.length === 0 || remainder.includes('/')) continue;
      result.push(entry.kind === 'directory' ? new Directory(entryKey) : new File(entryKey));
    }
    return result;
  }

  delete(): void {
    ops.push('Directory.delete');
    const failure = takeFailure('Directory.delete');
    if (failure !== null) throw failure;
    const key = normalize(this.uri);
    if (entries.get(key)?.kind !== 'directory') throw new Error('directory does not exist');
    const prefix = `${key}/`;
    for (const entryKey of [...entries.keys()]) {
      if (entryKey === key || entryKey.startsWith(prefix)) entries.delete(entryKey);
    }
  }
}

export const Paths = {
  document: { uri: 'file:///mock/document' },
  cache: { uri: 'file:///mock/cache' },
  info(uri: string): { exists: boolean; isDirectory: boolean | null } {
    ops.push('Paths.info');
    const failure = takeFailure('Paths.info');
    if (failure !== null) throw failure;
    if (uri.startsWith('file:///mock/document')) {
      const key = normalize(uri);
      const entry = entries.get(key);
      if (entry !== undefined) return { exists: true, isDirectory: entry.kind === 'directory' };
      // The mock root directories always exist.
      if (key === 'file:///mock/document' || key === 'file:///mock/cache') {
        return { exists: true, isDirectory: true };
      }
      return { exists: false, isDirectory: null };
    }
    if (uri.startsWith('file:///mock/cache')) {
      const key = normalize(uri);
      const entry = entries.get(key);
      if (entry !== undefined) return { exists: true, isDirectory: entry.kind === 'directory' };
      if (key === 'file:///mock/cache') return { exists: true, isDirectory: true };
      return { exists: false, isDirectory: null };
    }
    return { exists: false, isDirectory: null };
  },
};

export function __getFile(uri: string): string | null {
  const entry = entries.get(normalize(uri));
  return entry?.kind === 'file' ? decode(entry.content) : null;
}

export function __hasPath(uri: string): boolean {
  return entries.has(normalize(uri));
}

export function __setFile(uri: string, content: string): void {
  entries.set(normalize(uri), { kind: 'file', content: encode(content) });
}

export function __allPaths(): string[] {
  return [...entries.keys()].sort();
}
