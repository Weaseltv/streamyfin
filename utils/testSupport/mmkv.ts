import { mock } from "bun:test";

// The app exports one MMKV instance. Every consumer must clear the same store,
// even when another test imported that singleton first.
export const saved = new Map<string, string | number>();
mock.module("react-native-mmkv", () => ({
  createMMKV: () => ({
    getString: (key: string) => saved.get(key),
    getNumber: (key: string) => saved.get(key),
    set: (key: string, value: string | number) => void saved.set(key, value),
    contains: (key: string) => saved.has(key),
    remove: (key: string) => saved.delete(key),
  }),
}));
