import { storage } from "@/utils/mmkv";

/**
 * The grown-ups who chose to use this phone without a PIN although it has kids
 * (owner, 2026-12-24; kid profiles contract 12.7). Only this phone knows it:
 * nothing about it goes to the account or the website.
 */
const noPinKey = "weaselplex.phone.noPin";

function entry(serverUrl: string, userId: string): string {
  return `${serverUrl}|${userId}`;
}

function read(): string[] {
  const value = storage.getString(noPinKey);
  return value ? (JSON.parse(value) as string[]) : [];
}

/** Whether they chose it. It counts only while the profile has no PIN. */
export function choseNoPin(serverUrl: string, userId: string): boolean {
  return read().includes(entry(serverUrl, userId));
}

export function rememberNoPin(serverUrl: string, userId: string): void {
  if (choseNoPin(serverUrl, userId)) return;
  storage.set(noPinKey, JSON.stringify([...read(), entry(serverUrl, userId)]));
}

export function forgetNoPin(serverUrl: string, userId: string): void {
  if (!choseNoPin(serverUrl, userId)) return;
  const forgotten = entry(serverUrl, userId);
  storage.set(
    noPinKey,
    JSON.stringify(read().filter((value) => value !== forgotten)),
  );
}

export function forgetAllNoPin(): void {
  storage.remove(noPinKey);
}
