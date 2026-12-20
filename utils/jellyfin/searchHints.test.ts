import { describe, expect, test } from "bun:test";
import type { SearchHint } from "@jellyfin/sdk/lib/generated-client/models";
import {
  partitionMediaHints,
  partitionSearchHints,
  searchHintToBaseItemDto,
} from "./searchHints";

describe("searchHintToBaseItemDto", () => {
  test("maps movie hint with own primary, thumb, and backdrop tags", () => {
    const hint: SearchHint = {
      Id: "movie-1",
      Name: "Dune",
      Type: "Movie",
      MediaType: "Video",
      ProductionYear: 2021,
      RunTimeTicks: 93_000_000_000,
      PrimaryImageAspectRatio: 0.6667,
      PrimaryImageTag: "prim-tag",
      ThumbImageTag: "thumb-tag",
      ThumbImageItemId: "movie-1",
      BackdropImageTag: "bd-tag",
      BackdropImageItemId: "movie-1",
    };

    const dto = searchHintToBaseItemDto(hint);
    expect(dto).toEqual({
      Id: "movie-1",
      Name: "Dune",
      Type: "Movie",
      MediaType: "Video",
      ProductionYear: 2021,
      RunTimeTicks: 93_000_000_000,
      PrimaryImageAspectRatio: 0.6667,
      ImageTags: {
        Primary: "prim-tag",
        Thumb: "thumb-tag",
      },
      BackdropImageTags: ["bd-tag"],
    });
  });

  test("falls back to deprecated ItemId when Id is absent", () => {
    const dto = searchHintToBaseItemDto({
      ItemId: "legacy-id",
      Name: "Legacy",
      Type: "Movie",
      ThumbImageTag: "t1",
      BackdropImageTag: "b1",
    });

    expect(dto.Id).toBe("legacy-id");
    expect(dto.ImageTags).toEqual({ Thumb: "t1" });
    expect(dto.BackdropImageTags).toEqual(["b1"]);
  });

  test("maps episode parent thumb and parent backdrop when item IDs differ", () => {
    const hint: SearchHint = {
      Id: "ep-14",
      Name: "Ozymandias",
      Type: "Episode",
      MediaType: "Video",
      Series: "Breaking Bad",
      ParentIndexNumber: 5,
      IndexNumber: 14,
      PrimaryImageTag: "ep-prim",
      ThumbImageItemId: "series-bb",
      ThumbImageTag: "bb-thumb",
      BackdropImageItemId: "series-bb",
      BackdropImageTag: "bb-bd",
    };

    const dto = searchHintToBaseItemDto(hint);
    expect(dto).toEqual({
      Id: "ep-14",
      Name: "Ozymandias",
      Type: "Episode",
      MediaType: "Video",
      SeriesName: "Breaking Bad",
      ParentIndexNumber: 5,
      IndexNumber: 14,
      ImageTags: { Primary: "ep-prim" },
      ParentThumbItemId: "series-bb",
      ParentThumbImageTag: "bb-thumb",
      ParentBackdropItemId: "series-bb",
      ParentBackdropImageTags: ["bb-bd"],
    });
    expect(dto.BackdropImageTags).toBeUndefined();
    expect(dto.ImageTags?.Thumb).toBeUndefined();
  });

  test("treats dashed and undashed GUIDs as the same item", () => {
    const dto = searchHintToBaseItemDto({
      Id: "11111111-2222-3333-4444-555555555555",
      Name: "Andor",
      Type: "Series",
      ThumbImageItemId: "11111111222233334444555555555555",
      ThumbImageTag: "own-thumb",
      BackdropImageItemId: "11111111222233334444555555555555",
      BackdropImageTag: "own-bd",
    });

    expect(dto.ImageTags).toEqual({ Thumb: "own-thumb" });
    expect(dto.BackdropImageTags).toEqual(["own-bd"]);
    expect(dto.ParentThumbItemId).toBeUndefined();
    expect(dto.ParentBackdropItemId).toBeUndefined();
  });

  test("sets PrimaryImageTag for Person hints and omits image properties when absent", () => {
    const withPhoto = searchHintToBaseItemDto({
      Id: "p-1",
      Name: "Bryan Cranston",
      Type: "Person",
      PrimaryImageTag: "face-tag",
    }) as ReturnType<typeof searchHintToBaseItemDto> & {
      PrimaryImageTag?: string;
    };

    expect(withPhoto.ImageTags).toEqual({ Primary: "face-tag" });
    expect(withPhoto.PrimaryImageTag).toBe("face-tag");
    expect("BackdropImageTags" in withPhoto).toBe(false);

    const noPhoto = searchHintToBaseItemDto({
      Id: "p-2",
      Name: "Unknown Actor",
      Type: "Person",
    }) as ReturnType<typeof searchHintToBaseItemDto> & {
      PrimaryImageTag?: string;
    };

    expect("ImageTags" in noPhoto).toBe(false);
    expect("PrimaryImageTag" in noPhoto).toBe(false);
    expect("BackdropImageTags" in noPhoto).toBe(false);
  });
});

describe("partitionMediaHints", () => {
  test("partitions Movie, Series, Episode, and BoxSet while ignoring other types", () => {
    const hints: SearchHint[] = [
      { Id: "m1", Name: "Movie 1", Type: "Movie" },
      { Id: "p1", Name: "Actor 1", Type: "Person" },
      { Id: "s1", Name: "Show 1", Type: "Series" },
      { Id: "e1", Name: "Ep 1", Type: "Episode", Series: "Show 1" },
      { Id: "b1", Name: "Collection 1", Type: "BoxSet" },
      { Id: "a1", Name: "Song 1", Type: "Audio" },
      { Name: "No Id", Type: "Movie" },
    ];

    const result = partitionMediaHints(hints);
    expect(result.Movie.map((i) => i.Id)).toEqual(["m1"]);
    expect(result.Series.map((i) => i.Id)).toEqual(["s1"]);
    expect(result.Episode.map((i) => i.Id)).toEqual(["e1"]);
    expect(result.BoxSet.map((i) => i.Id)).toEqual(["b1"]);
  });

  test("enforces limitPerType independently per section and deduplicates IDs", () => {
    const hints: SearchHint[] = [
      { Id: "m1", Name: "M1", Type: "Movie" },
      { Id: "M-1", Name: "M1 dup", Type: "Movie" },
      { Id: "m2", Name: "M2", Type: "Movie" },
      { Id: "m3", Name: "M3", Type: "Movie" },
      { Id: "s1", Name: "S1", Type: "Series" },
      { Id: "s2", Name: "S2", Type: "Series" },
      { Id: "s3", Name: "S3", Type: "Series" },
    ];

    const result = partitionMediaHints(hints, 2);
    expect(result.Movie.map((i) => i.Id)).toEqual(["m1", "m2"]);
    expect(result.Series.map((i) => i.Id)).toEqual(["s1", "s2"]);
    expect(result.Episode).toEqual([]);
    expect(result.BoxSet).toEqual([]);
  });

  test("returns empty buckets when limitPerType <= 0", () => {
    const result = partitionMediaHints(
      [{ Id: "m1", Name: "M1", Type: "Movie" }],
      0,
    );
    expect(result).toEqual({ Movie: [], Series: [], Episode: [], BoxSet: [] });
  });
});

describe("partitionSearchHints", () => {
  test("partitions media and people together for adults and strips people for kids", () => {
    const hints = [
      { Id: "m1", Name: "Matrix", Type: "Movie" },
      { Id: "p1", Name: "Keanu Reeves", Type: "Person", PrimaryImageTag: "pt" },
      { Id: "e1", Name: "Pilot", Type: "Episode", Series: "Show" },
      { Id: "a1", Name: "Song", Type: "Audio" },
    ];
    const adult = partitionSearchHints(hints, 10, true);
    expect(adult.Movie).toHaveLength(1);
    expect(adult.Episode).toHaveLength(1);
    expect(adult.Person).toHaveLength(1);
    expect(adult.Person[0]?.ImageTags?.Primary).toBe("pt");

    const kid = partitionSearchHints(hints, 10, false);
    expect(kid.Movie).toHaveLength(1);
    expect(kid.Person).toEqual([]);
  });
});
