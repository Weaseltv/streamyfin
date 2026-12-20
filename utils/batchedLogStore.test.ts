import { describe, expect, it } from "bun:test";
import { createBatchedLogStore } from "./batchedLogStore";

function fixture(initial = "[]") {
  let persisted = initial;
  let reads = 0;
  let writes = 0;
  let failWrite = false;
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const store = createBatchedLogStore<{ id: number }>({
    read: () => {
      reads++;
      return persisted;
    },
    write: (value) => {
      if (failWrite) throw new Error("storage unavailable");
      writes++;
      persisted = value;
    },
    capacity: 3,
    schedule: (fn) => {
      const id = ++nextTimer;
      timers.set(id, fn);
      return id;
    },
    cancel: (id) => timers.delete(id as number),
  });
  return {
    store,
    counts: () => ({ reads, writes, timers: timers.size }),
    saved: () => JSON.parse(persisted),
    fail: (value: boolean) => {
      failWrite = value;
    },
    tick: () => {
      const pending = [...timers.values()];
      timers.clear();
      for (const callback of pending) callback();
    },
  };
}

describe("batched diagnostic log", () => {
  it("reads once and batches a burst without postponing the first timer", () => {
    const f = fixture();
    for (let id = 1; id <= 20; id++) f.store.append({ id });
    expect(f.counts()).toEqual({ reads: 1, writes: 0, timers: 1 });
    expect(f.store.read()).toEqual([{ id: 18 }, { id: 19 }, { id: 20 }]);
    f.tick();
    expect(f.counts()).toEqual({ reads: 1, writes: 1, timers: 0 });
    expect(f.saved()).toEqual(f.store.read());
  });

  it("flushes an urgent error and cancels the routine timer", () => {
    const f = fixture();
    f.store.append({ id: 1 });
    f.store.append({ id: 2 }, true);
    expect(f.saved()).toEqual([{ id: 1 }, { id: 2 }]);
    expect(f.counts()).toEqual({ reads: 1, writes: 1, timers: 0 });
    f.store.flush();
    expect(f.counts().writes).toBe(1);
  });

  it("bounds legacy logs and snapshots mutable caller data", () => {
    const f = fixture('[{"id":1},{"id":2},{"id":3},{"id":4}]');
    const entry = { id: 5 };
    f.store.append(entry);
    entry.id = 99;
    f.store.flush();
    expect(f.saved()).toEqual([{ id: 3 }, { id: 4 }, { id: 5 }]);
  });

  it("keeps the prior valid log on write failure and retries pending entries", () => {
    const f = fixture('[{"id":1}]');
    f.fail(true);
    f.store.append({ id: 2 }, true);
    expect(f.saved()).toEqual([{ id: 1 }]);
    expect(f.counts().timers).toBe(1);
    f.fail(false);
    f.tick();
    expect(f.saved()).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it("recovers corrupt persisted diagnostics and flushes a background boundary", () => {
    const f = fixture("invalid JSON");
    expect(f.store.read()).toEqual([]);
    f.store.append({ id: 1 });
    f.store.flush();
    expect(f.saved()).toEqual([{ id: 1 }]);
    expect(f.counts().timers).toBe(0);
  });

  it("rejects a circular entry without damaging the prior pending ring", () => {
    const f = fixture();
    f.store.append({ id: 1 });
    const versionBefore = f.store.version();
    const circular: any = { id: 2 };
    circular.self = circular;
    expect(() => f.store.append(circular)).toThrow();
    expect(f.store.version()).toBe(versionBefore);
    f.store.flush();
    expect(f.saved()).toEqual([{ id: 1 }]);
  });

  it("tracks monotonic version, caches read() by version, and incrementally parses appended entries", () => {
    const f = fixture('[{"id":1},{"id":2}]');
    expect(f.store.version()).toBe(0);
    const firstRead = f.store.read();
    expect(firstRead).toEqual([{ id: 1 }, { id: 2 }]);
    expect(f.store.read()).toBe(firstRead);

    const entry = { id: 3 };
    f.store.append(entry);
    entry.id = 999;
    expect(f.store.version()).toBe(1);

    const secondRead = f.store.read();
    expect(secondRead).not.toBe(firstRead);
    expect(secondRead).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    // Previously parsed slots retain object identity without re-parsing.
    expect(secondRead[0]).toBe(firstRead[0]);
    expect(secondRead[1]).toBe(firstRead[1]);
    expect(f.store.read()).toBe(secondRead);

    f.store.clear(true);
    expect(f.store.version()).toBe(2);
    expect(f.store.read()).toEqual([]);
    expect(f.saved()).toEqual([]);
  });

  it("lazy-hydrates on first access and notifies subscribers on append and clear", () => {
    const f = fixture('[{"id":1}]');
    expect(f.counts().reads).toBe(0);

    let notifications = 0;
    const unsubscribe = f.store.subscribe(() => {
      notifications++;
    });

    const circular: any = { id: 99 };
    circular.self = circular;
    expect(() => f.store.append(circular)).toThrow();
    expect(f.counts().reads).toBe(0);
    expect(notifications).toBe(0);

    expect(f.store.read()).toEqual([{ id: 1 }]);
    expect(f.counts().reads).toBe(1);

    f.store.append({ id: 2 });
    expect(notifications).toBe(1);

    f.store.clear(true);
    expect(notifications).toBe(2);
    expect(f.store.read()).toEqual([]);

    unsubscribe();
    f.store.append({ id: 3 });
    expect(notifications).toBe(2);
  });

  it("clear() before hydration does not resurrect persisted logs on later read", () => {
    const f = fixture('[{"id":1},{"id":2}]');
    expect(f.counts().reads).toBe(0);
    f.store.clear(true);
    expect(f.counts().reads).toBe(0);
    expect(f.store.read()).toEqual([]);
    expect(f.saved()).toEqual([]);
  });
});
