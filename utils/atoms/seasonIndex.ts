import { atom } from "jotai";

export type SeasonIndexState = {
  [seriesId: string]: number | string | null | undefined;
};

/** Last selected season per series ID, shared across SeasonPicker and tap-time prefetching. */
export const seasonIndexAtom = atom<SeasonIndexState>({});
