/**
 * Named `staleTime` durations, in milliseconds.
 *
 * These exist because several queries were written as `staleTime: 60`, which
 * React Query reads as 60 *milliseconds* — effectively "always stale", so every
 * mount refetched. The values below state the intent explicitly; a bare numeric
 * literal in a query is almost always that same bug.
 */
export const Freshness = {
  /** Live server state with no WebSocket push (sessions, playback negotiation). */
  live: 0,
  /** Continue Watching, Next Up, and Kid continue rows. */
  progression: 30 * 1000,
  /** Default QueryClient staleTime for general catalog/browse queries. */
  default: 2 * 60 * 1000,
  /** Item, series, season, episode, watchlist grid, and Seerr details. */
  detail: 5 * 60 * 1000,
  /** Library list, Recommended rows, collections, and Streaming Services. */
  catalog: 5 * 60 * 1000,
  /** People/cast metadata, filmography, and available filter facets. */
  person: 15 * 60 * 1000,
  /** How many titles a library holds, under its name on the Library tab. */
  libraryCount: 30 * 60 * 1000,
  /** A show's description, shown for a season or episode without one. */
  seriesOverview: 30 * 60 * 1000,
} as const;
