import { describe, expect, test } from "bun:test";
import {
  countNewEpisodes,
  firstOverview,
  NEW_EPISODE_BATCH_WINDOW_MS,
  NEW_EPISODE_PAGE_SIZE,
  recentlyAddedCardDetail,
  seasonCardCaption,
  seasonHeaderTitle,
  seasonPageHeader,
  showCardTitle,
  showPosterFor,
} from "./showCards";

/** A fake server: the dates newest first, served a page at a time. */
const server = (dates: (string | null)[]) => {
  const sorted = [...dates].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : Date.parse(b) - Date.parse(a),
  );
  const calls: number[] = [];
  const fetchPage = async (startIndex: number, limit: number) => {
    calls.push(startIndex);
    return sorted.slice(startIndex, startIndex + limit);
  };
  return { fetchPage, calls };
};

const at = (iso: string, n: number, stepMs = 60_000) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(iso) + i * stepMs).toISOString(),
  );

const newLabel = (count: number) => `${count} New`;
const seasonNumber = (n: number) => `Season ${n}`;
const labels = { newEpisodes: newLabel, seasonNumber };

describe("countNewEpisodes", () => {
  test("the window is 24 hours", () => {
    expect(NEW_EPISODE_BATCH_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
  });

  test("Black Gold: 11 on Dec 5 and 32 on Dec 8 reads 32, not 43", async () => {
    const { fetchPage } = server([
      ...at("2026-12-05T17:21:00Z", 11),
      ...at("2026-12-08T03:00:00Z", 32),
    ]);
    expect(await countNewEpisodes(fetchPage)).toBe(32);
  });

  test("an episode exactly 24 hours before the newest still counts", async () => {
    const { fetchPage } = server([
      "2026-12-08T12:00:00.000Z",
      "2026-12-07T12:00:00.000Z",
      "2026-12-07T11:59:59.999Z",
    ]);
    expect(await countNewEpisodes(fetchPage)).toBe(2);
  });

  test("stops at the first page when the batch ends inside it", async () => {
    const { fetchPage, calls } = server([
      ...at("2020-01-01T00:00:00Z", 600, 3_600_000),
      ...at("2026-12-08T00:00:00Z", 5),
    ]);
    expect(await countNewEpisodes(fetchPage)).toBe(5);
    expect(calls).toEqual([0]);
  });

  test("pages on while the batch fills whole pages", async () => {
    const { fetchPage, calls } = server([
      ...at("2020-01-01T00:00:00Z", 10, 3_600_000),
      ...at("2026-12-08T00:00:00Z", NEW_EPISODE_PAGE_SIZE * 2 + 3, 1000),
    ]);
    expect(await countNewEpisodes(fetchPage)).toBe(
      NEW_EPISODE_PAGE_SIZE * 2 + 3,
    );
    expect(calls).toEqual([
      0,
      NEW_EPISODE_PAGE_SIZE,
      NEW_EPISODE_PAGE_SIZE * 2,
    ]);
  });

  test("a batch of exactly one page asks once more and stops", async () => {
    const { fetchPage, calls } = server(
      at("2026-12-08T00:00:00Z", NEW_EPISODE_PAGE_SIZE),
    );
    expect(await countNewEpisodes(fetchPage)).toBe(NEW_EPISODE_PAGE_SIZE);
    expect(calls).toEqual([0, NEW_EPISODE_PAGE_SIZE]);
  });

  test("no episodes, or none with a date, count 0", async () => {
    expect(await countNewEpisodes(server([]).fetchPage)).toBe(0);
    expect(await countNewEpisodes(server([null]).fetchPage)).toBe(0);
  });

  test("a failed page fails the count", async () => {
    await expect(
      countNewEpisodes(async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
  });
});

describe("card text", () => {
  const season = {
    Type: "Season" as const,
    Name: "Season 4",
    IndexNumber: 4,
    SeriesName: "Mia and Me",
  };
  const series = { Type: "Series" as const, Name: "Black Gold" };
  const episode = {
    Type: "Episode" as const,
    Name: "One Week",
    SeriesName: "Blue Mountain State",
  };

  test("titles are the show's name", () => {
    expect(showCardTitle(season)).toBe("Mia and Me");
    expect(showCardTitle(series)).toBe("Black Gold");
    expect(showCardTitle(episode)).toBe("Blue Mountain State");
    expect(showCardTitle({ ...season, SeriesName: null })).toBe("Season 4");
  });

  test("a season reads Season 4 · 26 New, and Season 4 alone without a count", () => {
    expect(recentlyAddedCardDetail(season, 26, labels)).toBe(
      "Season 4 · 26 New",
    );
    expect(recentlyAddedCardDetail(season, undefined, labels)).toBe("Season 4");
    expect(recentlyAddedCardDetail(season, 0, labels)).toBe("Season 4");
    expect(
      recentlyAddedCardDetail(
        { Type: "Season", Name: "Season 40", IndexNumber: 40 },
        2,
        labels,
      ),
    ).toBe("Season 40 · 2 New");
  });

  test("Specials (Season 0, or no number) keep their name", () => {
    expect(
      recentlyAddedCardDetail(
        { Type: "Season", Name: "Specials", IndexNumber: 0 },
        3,
        labels,
      ),
    ).toBe("Specials · 3 New");
    expect(
      recentlyAddedCardDetail(
        { Type: "Season", Name: "Specials", IndexNumber: null },
        3,
        labels,
      ),
    ).toBe("Specials · 3 New");
  });

  test("a series reads 79 New, and nothing without a count", () => {
    expect(recentlyAddedCardDetail(series, 79, labels)).toBe("79 New");
    expect(recentlyAddedCardDetail(series, undefined, labels)).toBe("");
  });

  test("the season header names the show and the season", () => {
    expect(seasonHeaderTitle("Mia and Me", "Season 4")).toBe(
      "Mia and Me · Season 4",
    );
    expect(seasonHeaderTitle(undefined, "Season 4")).toBe("Season 4");
  });
});

describe("season cards outside Recently Added", () => {
  test("Somebody's Gotta Do It S4 reads the show's name over Season 4", () => {
    expect(
      seasonCardCaption(
        {
          Type: "Season",
          Name: "Season 4",
          SeriesName: "Somebody's Gotta Do It",
          IndexNumber: 4,
        },
        seasonNumber,
      ),
    ).toEqual({ title: "Somebody's Gotta Do It", detail: "Season 4" });
  });

  test("never a year or a New count, and the title is never Season 4", () => {
    const caption = seasonCardCaption(
      {
        Type: "Season",
        Name: "Season 4",
        SeriesName: "Mia and Me",
        IndexNumber: 4,
      },
      seasonNumber,
    );
    expect(caption.title).toBe("Mia and Me");
    expect(caption.detail).toBe("Season 4");
    expect(`${caption.title} ${caption.detail}`).not.toMatch(/New|20\d\d/);
  });

  test("Specials (Season 0, or no number) keep their name on the line", () => {
    for (const IndexNumber of [0, null]) {
      expect(
        seasonCardCaption(
          {
            Type: "Season",
            Name: "Specials",
            SeriesName: "Black Gold",
            IndexNumber,
          },
          seasonNumber,
        ),
      ).toEqual({ title: "Black Gold", detail: "Specials" });
    }
  });

  test("the line is the season number, not the server's season name", () => {
    expect(
      seasonCardCaption(
        {
          Type: "Season",
          Name: "Book Two: Earth",
          SeriesName: "Avatar: The Last Airbender",
          IndexNumber: 2,
        },
        seasonNumber,
      ).detail,
    ).toBe("Season 2");
  });

  test("a season the server sent without its show's name still has a title", () => {
    expect(
      seasonCardCaption(
        { Type: "Season", Name: "Season 2", IndexNumber: 2 },
        seasonNumber,
      ),
    ).toEqual({ title: "Season 2", detail: "Season 2" });
  });
});

describe("a show's page opened at a season (main app and kids profile)", () => {
  const show = { Name: "Mia and Me", Overview: "Show text" };

  test("reads Show · Season 4 over the season's description", () => {
    expect(
      seasonPageHeader(show, { Name: "Season 4", Overview: "Season text" }),
    ).toEqual({ title: "Mia and Me · Season 4", overview: "Season text" });
  });

  test("a season without a description shows the show's", () => {
    expect(seasonPageHeader(show, { Name: "Season 4", Overview: " " })).toEqual(
      { title: "Mia and Me · Season 4", overview: "Show text" },
    );
  });

  test("nothing to show when neither has a description", () => {
    expect(
      seasonPageHeader({ Name: "Beyond the Gates" }, { Name: "Season 2" })
        .overview,
    ).toBeUndefined();
  });
});

describe("firstOverview", () => {
  test("takes the first description that isn't empty", () => {
    expect(firstOverview("Season text", "Show text")).toBe("Season text");
    expect(firstOverview(null, "Show text")).toBe("Show text");
    expect(firstOverview("", "  \n", "Show text")).toBe("Show text");
    expect(firstOverview(undefined, "")).toBeUndefined();
  });

  test("an episode page (main app and kids profile) without a description shows the show's", () => {
    expect(firstOverview("", "Mia and Me show text")).toBe(
      "Mia and Me show text",
    );
    expect(firstOverview("Strange Tides text", "Mia and Me show text")).toBe(
      "Strange Tides text",
    );
  });
});

describe("showPosterFor", () => {
  test("a season without a poster draws the show's", () => {
    expect(
      showPosterFor({
        Type: "Season",
        ImageTags: {},
        SeriesId: "show",
        SeriesPrimaryImageTag: "tag",
      }),
    ).toEqual({ seriesId: "show", tag: "tag" });
  });

  test("a season with a poster draws its own", () => {
    expect(
      showPosterFor({
        Type: "Season",
        ImageTags: { Primary: "own" },
        SeriesId: "show",
        SeriesPrimaryImageTag: "tag",
      }),
    ).toBeNull();
  });

  test("an episode draws the show's, a series its own", () => {
    expect(
      showPosterFor({
        Type: "Episode",
        ImageTags: { Primary: "still" },
        SeriesId: "show",
      }),
    ).toEqual({ seriesId: "show", tag: undefined });
    expect(
      showPosterFor({ Type: "Series", ImageTags: { Primary: "own" } }),
    ).toBeNull();
  });
});
