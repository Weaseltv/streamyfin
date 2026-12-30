import { expect, test } from "bun:test";
import type { DownloadedItem } from "@/providers/Downloads/types";
import { buildDownloadRows } from "./downloadRows";

const episode = (
  id: string,
  SeriesId: string | undefined,
  SeriesName: string,
  IndexNumber = 1,
) =>
  ({
    item: {
      Id: id,
      Type: "Episode",
      SeriesId,
      SeriesName,
      ParentIndexNumber: 1,
      IndexNumber,
    },
    videoFileSize: 10,
  }) as DownloadedItem;

/** What holding down each show's header offers to delete. */
const headers = (downloads: DownloadedItem[]) =>
  buildDownloadRows(downloads).rows.flatMap((row) =>
    row.kind === "series" ? [row.items.map((item) => item.Id)] : [],
  );
const keys = (downloads: DownloadedItem[]) =>
  buildDownloadRows(downloads).rows.map((row) => row.key);

test("two shows with the same name each get their own header and episodes", () => {
  const downloads = [
    episode("old-1", "ghosts-uk", "Ghosts"),
    episode("new-1", "ghosts-us", "Ghosts"),
    episode("old-2", "ghosts-uk", "Ghosts", 2),
  ];
  expect(headers(downloads)).toEqual([["old-1", "old-2"], ["new-1"]]);
  expect(new Set(keys(downloads)).size).toBe(keys(downloads).length);
});

test("a show renamed between two downloads stays under one header", () => {
  const downloads = [
    episode("a-1", "a", "Old name"),
    episode("a-2", "a", "New name", 2),
  ];
  expect(headers(downloads)).toEqual([["a-1", "a-2"]]);
});

test("episodes that don't say which show they belong to are never grouped", () => {
  const downloads = [
    episode("known", "ghosts-uk", "Ghosts"),
    episode("loose-1", undefined, "Ghosts"),
    episode("loose-2", undefined, "Ghosts", 2),
  ];
  expect(headers(downloads)).toEqual([["known"], ["loose-1"], ["loose-2"]]);
  expect(new Set(keys(downloads)).size).toBe(keys(downloads).length);
});
