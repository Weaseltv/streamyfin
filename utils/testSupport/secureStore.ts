import { mock } from "bun:test";

export const secure = new Map<string, string>();
const getItem = (key: string) => secure.get(key) ?? null;
const setItem = (key: string, value: string) => void secure.set(key, value);

mock.module("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
  getItem,
  setItem,
  getItemAsync: async (key: string) => getItem(key),
  setItemAsync: async (key: string, value: string) => setItem(key, value),
  deleteItemAsync: async (key: string) => void secure.delete(key),
}));
