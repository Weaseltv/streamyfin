import type { HttpFailure } from "./progressRunner";
import { retryAfterMs } from "./recovery";
import {
  decodeTitle,
  type TitleKey,
  type TitleProgress,
} from "./titleProgress";

export const TITLE_TTL = 60_000;
const BATCH_LIMIT = 40;
type Results = Map<TitleKey, TitleProgress>;
type Read = (
  path: string,
  signal: AbortSignal,
) => Promise<{ kind: "ok"; body: unknown } | HttpFailure>;

function batchPath(keys: TitleKey[]) {
  const params = [];
  for (const type of ["movie", "tv"]) {
    const ids = keys
      .filter((k) => k.startsWith(`${type}/`))
      .map((k) => k.split("/")[1]);
    if (ids.length) params.push(`${type}=${ids.join(",")}`);
  }
  return `titles?${params.join("&")}`;
}

/** Lifetime is one verified transport. Cache misses and in-flight batches too, by type + id. */
export class TitleClient {
  private cache = new Map<
    TitleKey,
    { until: number; result: Promise<Results> }
  >();
  private retryAt = 0;
  private calls = new Set<AbortController>();

  constructor(
    private read: Read,
    private authIssue: () => void,
    private now = Date.now,
  ) {}

  dispose() {
    for (const call of this.calls) call.abort();
    this.cache.clear();
  }

  private async fetch(path: string, signal?: AbortSignal): Promise<Results> {
    const result: Results = new Map();
    if (signal?.aborted || this.now() < this.retryAt) return result;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort);
    this.calls.add(controller);
    const timer = setTimeout(abort, 15_000);
    try {
      const response = await this.read(path, controller.signal);
      if (controller.signal.aborted) return result;
      if (response.kind === "http") {
        if (response.status === 401) this.authIssue();
        if (response.status === 503 || response.status === 429) {
          const now = this.now();
          this.retryAt = Math.max(
            this.retryAt,
            now + retryAfterMs(response.retryAfter, now),
          );
        }
        return result;
      }
      const values = path.startsWith("title/")
        ? [response.body]
        : (response.body as { titles?: unknown } | null)?.titles;
      if (Array.isArray(values)) {
        for (const value of values) {
          const entry = decodeTitle(value);
          if (entry) result.set(...entry);
        }
      }
    } catch {
      // A missing endpoint, timeout or bad payload leaves the Seerr UI intact.
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      this.calls.delete(controller);
    }
    return result;
  }

  async detail(key: TitleKey, signal: AbortSignal) {
    return (await this.fetch(`title/${key}`, signal)).get(key);
  }

  async batch(keys: readonly TitleKey[]): Promise<Results> {
    const now = this.now();
    for (const [key, entry] of this.cache) {
      if (entry.until <= now) this.cache.delete(key);
    }
    const missing = [...new Set(keys)].filter((key) => !this.cache.has(key));
    for (let i = 0; i < missing.length; i += BATCH_LIMIT) {
      const chunk = missing.slice(i, i + BATCH_LIMIT);
      const result = this.fetch(batchPath(chunk));
      for (const key of chunk)
        this.cache.set(key, { until: now + TITLE_TTL, result });
    }
    const results: Results = new Map();
    await Promise.all(
      keys.map(async (key) => {
        const entry = this.cache.get(key);
        const value = (await entry?.result)?.get(key);
        if (value) results.set(key, value);
      }),
    );
    return results;
  }
}
