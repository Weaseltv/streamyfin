import { beforeEach, expect, test } from "bun:test";
import {
  MediaStatus,
  MediaType,
} from "@/utils/jellyseerr/server/constants/media";
import {
  clearTappedSeerrCards,
  holdTappedSeerrCard,
  holdTappedSeerrPerson,
  peekTappedSeerrCard,
  peekTappedSeerrPerson,
  type TappedSeerrTitlePreview,
} from "./tappedSeerrCard";

beforeEach(clearTappedSeerrCards);

test("holds and peeks Seerr title previews keyed by mediaType and id", () => {
  const movieKey = holdTappedSeerrCard({
    id: 550,
    mediaType: MediaType.MOVIE,
    title: "Fight Club",
    releaseYear: 1999,
    posterPath: "/poster.jpg",
    backdropPath: "/backdrop.jpg",
    overview: "An insomniac office worker...",
    voteAverage: 8.4,
    voteCount: 28000,
    genreIds: [18, 53],
    mediaInfo: { status: MediaStatus.PROCESSING, mediaType: MediaType.MOVIE },
    posterSrc:
      "https://requests.example.test/_next/image?url=poster&w=384&q=75",
  });
  expect(movieKey).toBe("movie:550");

  // Same TMDB numeric id for TV does not collide with Movie
  const tvKey = holdTappedSeerrCard({
    id: 550,
    mediaType: MediaType.TV,
    title: "TV Show 550",
    releaseYear: 2021,
  });
  expect(tvKey).toBe("tv:550");

  expect(peekTappedSeerrCard("movie", 550)).toEqual({
    id: 550,
    mediaType: "movie",
    title: "Fight Club",
    releaseYear: 1999,
    posterPath: "/poster.jpg",
    backdropPath: "/backdrop.jpg",
    overview: "An insomniac office worker...",
    voteAverage: 8.4,
    voteCount: 28000,
    genreIds: [18, 53],
    mediaInfo: { status: MediaStatus.PROCESSING, mediaType: MediaType.MOVIE },
    posterSrc:
      "https://requests.example.test/_next/image?url=poster&w=384&q=75",
  });
  // Accepts string id (from route params) and validates matching cardParam
  expect(peekTappedSeerrCard("movie", "550", "movie:550")?.title).toBe(
    "Fight Club",
  );
  expect(peekTappedSeerrCard("tv", "550", "tv:550")?.title).toBe("TV Show 550");

  // Mismatched or explicitly null cardParam returns undefined
  expect(peekTappedSeerrCard("movie", 550, "tv:550")).toBeUndefined();
  expect(peekTappedSeerrCard("movie", 550, "movie:551")).toBeUndefined();
  expect(peekTappedSeerrCard("movie", 550, null)).toBeUndefined();
});

test("rejects invalid title ids or mediaTypes and omits empty optional fields", () => {
  expect(
    holdTappedSeerrCard({ id: 0, mediaType: "movie", title: "Zero" }),
  ).toBeUndefined();
  expect(
    holdTappedSeerrCard({ id: -5, mediaType: "tv", title: "Neg" }),
  ).toBeUndefined();
  expect(
    holdTappedSeerrCard({ id: Number.NaN, mediaType: "movie" }),
  ).toBeUndefined();
  expect(
    holdTappedSeerrCard({
      id: 42,
      mediaType: "person" as unknown as TappedSeerrTitlePreview["mediaType"],
    }),
  ).toBeUndefined();

  const key = holdTappedSeerrCard({
    id: 42,
    mediaType: "movie",
    title: "",
    overview: "",
    voteAverage: 0,
  });
  expect(key).toBe("movie:42");
  const held = peekTappedSeerrCard("movie", 42)!;
  expect(held).toEqual({ id: 42, mediaType: "movie", voteAverage: 0 });
  expect("title" in held).toBe(false);
  expect("overview" in held).toBe(false);
});

test("evicts oldest Seerr title previews beyond 8 entries and refreshes recency on re-tap", () => {
  for (let i = 1; i <= 10; i++) {
    holdTappedSeerrCard({
      id: i,
      mediaType: "movie",
      title: `Movie ${i}`,
    });
  }
  expect(peekTappedSeerrCard("movie", 1)).toBeUndefined();
  expect(peekTappedSeerrCard("movie", 2)).toBeUndefined();
  expect(peekTappedSeerrCard("movie", 3)?.title).toBe("Movie 3");
  expect(peekTappedSeerrCard("movie", 10)?.title).toBe("Movie 10");

  // Re-tapping Movie 3 moves it to newest, so adding Movie 11 evicts Movie 4
  holdTappedSeerrCard({ id: 3, mediaType: "movie", title: "Movie 3 updated" });
  holdTappedSeerrCard({ id: 11, mediaType: "movie", title: "Movie 11" });
  expect(peekTappedSeerrCard("movie", 3)?.title).toBe("Movie 3 updated");
  expect(peekTappedSeerrCard("movie", 4)).toBeUndefined();
  expect(peekTappedSeerrCard("movie", 11)?.title).toBe("Movie 11");
});

test("holds, peeks, validates and LRU-evicts Seerr person previews independently from titles", () => {
  // Fill titles first so we confirm person map has its own 8-entry LRU budget
  for (let i = 1; i <= 8; i++) {
    holdTappedSeerrCard({ id: i, mediaType: "movie", title: `M${i}` });
  }

  const key = holdTappedSeerrPerson({
    id: 287,
    name: "Brad Pitt",
    profilePath: "/brad.jpg",
    knownForDepartment: "Acting",
    posterSrc: "https://requests.example.test/_next/image?url=brad&w=256&q=75",
  });
  expect(key).toBe("287");
  expect(peekTappedSeerrPerson(287)).toEqual({
    id: 287,
    name: "Brad Pitt",
    profilePath: "/brad.jpg",
    knownForDepartment: "Acting",
    posterSrc: "https://requests.example.test/_next/image?url=brad&w=256&q=75",
  });
  expect(peekTappedSeerrPerson("287", "287")?.name).toBe("Brad Pitt");
  expect(peekTappedSeerrPerson("287", "999")).toBeUndefined();
  expect(peekTappedSeerrPerson("287", null)).toBeUndefined();
  expect(holdTappedSeerrPerson({ id: 0, name: "Invalid" })).toBeUndefined();

  // Adding people does not evict titles
  for (let i = 1; i <= 10; i++) {
    holdTappedSeerrPerson({ id: i, name: `Person ${i}` });
  }
  expect(peekTappedSeerrCard("movie", 1)?.title).toBe("M1");
  expect(peekTappedSeerrPerson(287)).toBeUndefined();
  expect(peekTappedSeerrPerson(1)).toBeUndefined();
  expect(peekTappedSeerrPerson(2)).toBeUndefined();
  expect(peekTappedSeerrPerson(3)?.name).toBe("Person 3");
  expect(peekTappedSeerrPerson(10)?.name).toBe("Person 10");

  clearTappedSeerrCards();
  expect(peekTappedSeerrCard("movie", 1)).toBeUndefined();
  expect(peekTappedSeerrPerson(10)).toBeUndefined();
});
