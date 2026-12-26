import { afterEach, describe, expect, it } from "bun:test";
import { setImmediate } from "node:timers/promises";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import axios, {
  AxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from "axios";
import type { Results } from "@/utils/jellyseerr/server/models/Search";
import {
  fetchRequestSearchPage,
  type RequestSearchResults,
  requestSearchOptions,
  requestSearchResults,
} from "./requestSearch";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

// Exercise Axios's configured client and URL serializer without binding ports.
function server(
  reply: (
    url: URL,
    config: InternalAxiosRequestConfig,
  ) => RequestSearchResults | Promise<RequestSearchResults>,
  baseURL = "https://requests.example",
): AxiosInstance {
  const client = axios.create({
    baseURL,
    headers: { "X-Test-Session": "configured-client" },
    adapter: async (config) => ({
      config,
      data: await reply(new URL(client.getUri(config)), config),
      status: 200,
      statusText: "OK",
      headers: {},
    }),
  });
  return client;
}

function cache() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 3, retryDelay: 1 } },
  });
  cleanup.push(() => client.clear());
  return client;
}

function search(client: AxiosInstance, query = "dragon") {
  const observer = new InfiniteQueryObserver(
    cache(),
    requestSearchOptions(client, query, 1),
  );
  const settled = Promise.withResolvers<void>();
  cleanup.push(
    observer.subscribe((state) => {
      if (state.isSuccess || state.isError) settled.resolve();
    }),
  );
  return { observer, ready: settled.promise };
}

function result(id: number, mediaType = "movie") {
  return { id, mediaType, title: `Movie ${id}` } as Results;
}

function page(
  number = 1,
  totalPages = 1,
  results = [result(number)],
): RequestSearchResults {
  return { page: number, totalPages, totalResults: totalPages, results };
}

describe("request search transport and pagination", () => {
  it.each([
    [" dragon ", "dragon"],
    [
      "(500) Ocean's! * & + 100% Señor 日本語",
      "%28500%29%20Ocean%27s%21%20%2A%20%26%20%2B%20100%25%20Se%C3%B1or%20%E6%97%A5%E6%9C%AC%E8%AA%9E",
    ],
  ])(
    "trims and percent-encodes the title through the configured client: %s",
    async (query, encoded) => {
      const received: string[] = [];
      const client = server((url, config) => {
        expect(config.headers.get("X-Test-Session")).toBe("configured-client");
        received.push(url.pathname + url.search);
        return page();
      });
      await fetchRequestSearchPage(client, { query, page: 1 });
      expect(received).toEqual([`/api/v1/search?query=${encoded}&page=1`]);
    },
  );

  it("shows page one without requesting later pages, and keeps it during Load more", async () => {
    const received: number[] = [];
    const nextPage = Promise.withResolvers<RequestSearchResults>();
    const { observer, ready } = search(
      server((url) => {
        const number = Number(url.searchParams.get("page"));
        received.push(number);
        return number === 1 ? page(1, 2) : nextPage.promise;
      }),
    );
    await ready;
    expect(received).toEqual([1]);
    expect(observer.getCurrentResult().hasNextPage).toBe(true);

    const more = observer.fetchNextPage();
    expect(observer.getCurrentResult().isFetchingNextPage).toBe(true);
    expect(observer.getCurrentResult().data?.pages).toEqual([page(1, 2)]);
    expect(observer.getCurrentResult().isLoading).toBe(false);
    nextPage.resolve(page(2, 2));
    const completed = await more;
    expect(completed.data?.pages).toEqual([page(1, 2), page(2, 2)]);
    expect(completed.hasNextPage).toBe(false);
    await observer.fetchNextPage();
    expect(received).toEqual([1, 2]);
  });

  it("cancels an obsolete search and never replaces the new title's results", async () => {
    const started = Promise.withResolvers<InternalAxiosRequestConfig>();
    const slow = Promise.withResolvers<RequestSearchResults>();
    const received: string[] = [];
    const client = server((url, config) => {
      const query = url.searchParams.get("query")!;
      received.push(query);
      if (query === "dra") {
        started.resolve(config);
        return slow.promise;
      }
      return page(1, 1, [result(2)]);
    });
    const { observer, ready } = search(client, "dra");
    const initial = await started.promise;
    observer.setOptions(requestSearchOptions(client, "dragon", 1));
    await ready;
    expect(initial.signal?.aborted).toBe(true);
    slow.resolve(page(1, 1, [result(1)]));
    // Let the old adapter and query callbacks finish before checking the UI.
    await setImmediate();
    expect(observer.getCurrentResult().data?.pages[0].results).toEqual([
      result(2),
    ]);
    expect(received).toEqual(["dra", "dragon"]);
  });

  it("reuses a recent search and scopes cached availability to server and user", async () => {
    let requests = 0;
    const reply = () => {
      requests++;
      return page();
    };
    const client = server(reply);
    const otherServer = server(reply, "https://other.example");
    const queryClient = cache();
    const fetch = (title: string, user: number, api = client) =>
      queryClient.fetchInfiniteQuery(requestSearchOptions(api, title, user));
    await fetch("dragon", 1);
    await fetch(" dragon ", 1);
    expect(requests).toBe(1);
    await fetch("dragon", 2);
    await fetch("dragon", 1, otherServer);
    expect(requests).toBe(3);
    await queryClient.invalidateQueries({ queryKey: ["search", "jellyseerr"] });
    await fetch("dragon", 1);
    expect(requests).toBe(4);
  });

  it("surfaces a stalled server once, then supports an explicit retry", async () => {
    const timeouts: number[] = [];
    const { observer, ready } = search(
      server((_, config) => {
        timeouts.push(config.timeout!);
        if (timeouts.length === 1)
          throw new AxiosError("timeout", "ECONNABORTED", config);
        return page();
      }),
    );
    await ready;
    expect(observer.getCurrentResult().isError).toBe(true);
    expect(observer.getCurrentResult().isFetching).toBe(false);
    expect(timeouts).toEqual([15_000]);
    const retried = await observer.refetch();
    expect(retried.isSuccess).toBe(true);
    expect(timeouts).toEqual([15_000, 15_000]);
  });

  it("preserves successful pages if Load more fails, then retries the failed page", async () => {
    const received: number[] = [];
    const { observer, ready } = search(
      server((url) => {
        const number = Number(url.searchParams.get("page"));
        received.push(number);
        if (received.length === 2) throw new Error("unavailable");
        return page(number, 2);
      }),
    );
    await ready;
    const failed = await observer.fetchNextPage();
    expect(failed.isFetchNextPageError).toBe(true);
    expect(failed.data?.pages).toEqual([page(1, 2)]);
    expect(failed.isLoading).toBe(false);
    const retried = await observer.fetchNextPage();
    expect(retried.data?.pages).toEqual([page(1, 2), page(2, 2)]);
    expect(received).toEqual([1, 2, 2]);
  });

  it("does not search an empty title or a disconnected server", () => {
    const client = server(() => page());
    expect(requestSearchOptions(client, "   ", 1).enabled).toBe(false);
    expect(requestSearchOptions(undefined, "dragon", 1).enabled).toBe(false);
  });

  it("deduplicates repeated pages without dropping movies and series sharing an ID", () => {
    const movie = result(1);
    const series = result(1, "tv");
    expect(
      requestSearchResults([page(1, 2, [movie]), page(2, 2, [movie, series])]),
    ).toEqual([movie, series]);
  });
});
