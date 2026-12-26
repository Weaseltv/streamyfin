import { describe, expect, test } from "bun:test";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
// React Native installs this implementation, which lacks throwIfAborted.
import { AbortController as NativeAbortController } from "abort-controller/dist/abort-controller";
import {
  getAlphabetTouchLetter,
  getLibraryLetter,
  getNextLibraryPage,
  getPreviousLibraryPage,
  LIBRARY_ALPHABET,
  loadLibraryAlphabet,
} from "./libraryAlphabet";

const item = (id: number, sortName: string, name = sortName): BaseItemDto => ({
  Id: String(id),
  SortName: sortName,
  Name: name,
});

describe("library alphabet", () => {
  test("follows server sort titles, articles, accents and the # bucket", () => {
    expect(getLibraryLetter(item(1, "matrix", "The Matrix"))).toBe("M");
    expect(getLibraryLetter(item(2, "zebra", "A Custom Title"))).toBe("Z");
    expect(getLibraryLetter({ Name: "  Éclair" })).toBe("E");
    for (const name of [
      "12 Monkeys",
      "#Alive",
      '"Sr."',
      "東京",
      "",
      undefined,
    ]) {
      expect(getLibraryLetter({ Name: name })).toBe("#");
    }
  });

  test("keeps the first position of each letter across a batch boundary", async () => {
    const requests: number[] = [];
    const index = await loadLibraryAlphabet(async (start, limit) => {
      requests.push(start);
      expect(limit).toBe(2500);
      return {
        Items:
          start === 0
            ? [item(0, "12 monkeys"), item(1, "alien")]
            : [item(2, "argo"), item(3, "zulu")],
        TotalRecordCount: 4,
      };
    });
    expect(requests).toEqual([0, 2]);
    expect(index).toEqual({
      totalCount: 4,
      entries: [
        { letter: "#", index: 0, itemId: "0" },
        { letter: "A", index: 1, itemId: "1" },
        { letter: "Z", index: 3, itemId: "3" },
      ],
    });
  });

  test("preserves descending server order and omits unavailable letters", async () => {
    const items = [
      item(1, "zulu"),
      item(2, "zebra"),
      item(3, "matrix"),
      item(4, "alpha"),
      item(5, "42"),
    ];
    const result = await loadLibraryAlphabet(async () => ({
      Items: items,
      TotalRecordCount: items.length,
    }));
    expect(result.entries.map((entry) => [entry.letter, entry.index])).toEqual([
      ["Z", 0],
      ["M", 2],
      ["A", 3],
      ["#", 4],
    ]);
  });

  test("stops on empty results and supports a server that omits the count", async () => {
    const starts: number[] = [];
    const result = await loadLibraryAlphabet(async (start) => {
      starts.push(start);
      return { Items: start === 0 ? [item(0, "alpha")] : [] };
    });
    expect(starts).toEqual([0, 1]);
    expect(result.totalCount).toBe(1);
    expect(
      (
        await loadLibraryAlphabet(async () => ({
          Items: [],
          TotalRecordCount: 0,
        }))
      ).entries,
    ).toEqual([]);
  });

  test("cancels a superseded filter index before requesting another batch", async () => {
    for (const Controller of [AbortController, NativeAbortController]) {
      const controller = new Controller();
      let calls = 0;
      await expect(
        loadLibraryAlphabet(
          async () => {
            calls++;
            controller.abort();
            return { Items: [item(1, "alpha")], TotalRecordCount: 8000 };
          },
          controller.signal as unknown as AbortSignal,
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(calls).toBe(1);
    }
  });

  test("does not request titles if the phone signal is already aborted", async () => {
    const controller = new NativeAbortController();
    controller.abort();
    let calls = 0;
    await expect(
      loadLibraryAlphabet(
        async () => {
          calls++;
          return { Items: [item(1, "alpha")], TotalRecordCount: 1 };
        },
        controller.signal as unknown as AbortSignal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(0);
  });

  test("rejects changing library counts rather than publishing wrong offsets", async () => {
    await expect(
      loadLibraryAlphabet(async (start) => ({
        Items: [item(start, "alpha")],
        TotalRecordCount: start === 0 ? 2 : 3,
      })),
    ).rejects.toThrow("Library changed");
  });

  test("touch selection clamps the rail edges and works in reverse order", () => {
    expect(getAlphabetTouchLetter(-12, 540, LIBRARY_ALPHABET)).toBe("#");
    expect(getAlphabetTouchLetter(540, 540, LIBRARY_ALPHABET)).toBe("Z");
    expect(getAlphabetTouchLetter(5400, 540, LIBRARY_ALPHABET)).toBe("Z");
    expect(getAlphabetTouchLetter(260, 540, LIBRARY_ALPHABET)).toBe("M");
    expect(
      getAlphabetTouchLetter(0, 540, [...LIBRARY_ALPHABET].reverse()),
    ).toBe("Z");
    expect(getAlphabetTouchLetter(1, 0, LIBRARY_ALPHABET)).toBeUndefined();
  });
});

describe("navigation from an arbitrary library page", () => {
  test("next offsets include the jump origin and stop on the last or empty page", () => {
    expect(
      getNextLibraryPage(
        { Items: [item(1, "Z"), item(2, "Z")], TotalRecordCount: 8324 },
        8208,
      ),
    ).toBe(8210);
    expect(
      getNextLibraryPage(
        { Items: [item(1, "Z")], TotalRecordCount: 8324 },
        8323,
      ),
    ).toBeUndefined();
    expect(
      getNextLibraryPage({ Items: [], TotalRecordCount: 8324 }, 8208),
    ).toBeUndefined();
    expect(getPreviousLibraryPage(8208, 36)).toBe(8172);
    expect(getPreviousLibraryPage(20, 36)).toBe(0);
    expect(getPreviousLibraryPage(0, 36)).toBeUndefined();
  });

  test("continues pagination without a total and stops on a short or empty page", () => {
    const fullPage = Array.from({ length: 24 }, (_, i) =>
      item(i, `Title ${i}`),
    );
    const shortPage = Array.from({ length: 11 }, (_, i) =>
      item(i, `Short ${i}`),
    );
    expect(
      getNextLibraryPage({ Items: fullPage, TotalRecordCount: 0 }, 0, 24),
    ).toBe(24);
    expect(
      getNextLibraryPage({ Items: fullPage, TotalRecordCount: 0 }, 24, 24),
    ).toBe(48);
    expect(
      getNextLibraryPage({ Items: shortPage, TotalRecordCount: 0 }, 48, 24),
    ).toBeUndefined();
    expect(
      getNextLibraryPage({ Items: [], TotalRecordCount: 0 }, 48, 24),
    ).toBeUndefined();
    // Without pageSize, a non-empty page with TotalRecordCount: 0 still advances
    expect(
      getNextLibraryPage({ Items: shortPage, TotalRecordCount: 0 }, 0),
    ).toBe(11);
    // When TotalRecordCount > 0, it remains authoritative even if count === pageSize
    expect(
      getNextLibraryPage({ Items: fullPage, TotalRecordCount: 24 }, 0, 24),
    ).toBeUndefined();
    expect(
      getNextLibraryPage({ Items: fullPage, TotalRecordCount: 48 }, 0, 24),
    ).toBe(24);
  });
});
