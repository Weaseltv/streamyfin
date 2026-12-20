interface LogStoreOptions {
  read: () => string | undefined;
  write: (value: string) => void;
  capacity?: number;
  batchMs?: number;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
}

/** Capture each entry once; serialize the bounded ring only when saving. */
export function createBatchedLogStore<T>({
  read,
  write,
  capacity = 100,
  batchMs = 1000,
  schedule = (callback, delay) => setTimeout(callback, delay),
  cancel = (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}: LogStoreOptions) {
  let hydrated = false;
  let entries: string[] = [];
  let parsed: (T | undefined)[] = [];

  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    try {
      const stored = read();
      const initial: unknown = stored ? JSON.parse(stored) : [];
      if (Array.isArray(initial)) {
        const bounded = initial.slice(-capacity) as T[];
        parsed = bounded;
        entries = bounded.map((entry) => JSON.stringify(entry));
      }
    } catch {
      // Corrupt diagnostics must not prevent app startup or error reporting.
    }
  };

  let timer: unknown;
  let dirty = false;
  let currentVersion = 0;
  let cached: T[] | undefined;
  let cachedVersion = -1;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const serialized = () => `[${entries.join(",")}]`;
  const queueSave = () => {
    if (timer !== undefined) return;
    timer = schedule(() => {
      timer = undefined;
      flush();
    }, batchMs);
  };
  const flush = () => {
    if (timer !== undefined) {
      cancel(timer);
      timer = undefined;
    }
    if (!dirty) return;
    try {
      write(serialized());
      dirty = false;
    } catch {
      // Keep the pending ring and retry; leave the prior persisted log valid.
      queueSave();
    }
  };

  return {
    append(entry: T, urgent = false) {
      // Snapshot now so later caller mutations cannot alter an earlier log
      // and unserializable payloads throw before mutating store state.
      const serializedEntry = JSON.stringify(entry);
      hydrate();
      entries.push(serializedEntry);
      parsed.push(undefined);
      if (entries.length > capacity) {
        const overflow = entries.length - capacity;
        entries.splice(0, overflow);
        parsed.splice(0, overflow);
      }
      currentVersion++;
      cached = undefined;
      dirty = true;
      if (urgent) flush();
      else queueSave();
      notify();
    },
    clear(urgent = false) {
      hydrated = true;
      entries = [];
      parsed = [];
      currentVersion++;
      cached = undefined;
      dirty = true;
      if (urgent) flush();
      else queueSave();
      notify();
    },
    read(): T[] {
      hydrate();
      if (cached !== undefined && cachedVersion === currentVersion) {
        return cached;
      }
      for (let i = 0; i < entries.length; i++) {
        if (parsed[i] === undefined) {
          parsed[i] = JSON.parse(entries[i]) as T;
        }
      }
      cached = parsed.slice() as T[];
      cachedVersion = currentVersion;
      return cached;
    },
    version(): number {
      return currentVersion;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    flush,
  };
}
