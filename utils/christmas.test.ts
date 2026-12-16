import { expect, test } from "bun:test";
import { canShowSnow, isChristmas, untilCalendarCheck } from "./christmas";

test("the decorations follow each local December, including midnight while open", () => {
  for (const year of [2026, 2027]) {
    const november = new Date(year, 10, 30, 23, 59, 59, 700);
    const december = new Date(year, 11, 31, 23, 59, 59, 800);
    expect(isChristmas(november)).toBe(false);
    expect(untilCalendarCheck(november)).toBe(300);
    expect(isChristmas(new Date(year, 11, 1))).toBe(true);
    expect(isChristmas(december)).toBe(true);
    expect(untilCalendarCheck(december)).toBe(200);
    expect(isChristmas(new Date(year + 1, 0, 1))).toBe(false);
  }
});

test("snow follows navigation and stops for either player", () => {
  for (const route of [
    ["login"],
    ["(auth)", "(tabs)", "(home)"],
    ["(auth)", "(tabs)", "(search)"],
    ["(auth)", "(tabs)", "(requests)"],
    ["(auth)", "(tabs)", "(home)", "items", "page"],
    ["(auth)", "(tabs)", "(home)", "settings", "playback-controls", "page"],
  ]) {
    expect(canShowSnow(route, false)).toBe(true);
    expect(canShowSnow(route, true)).toBe(false);
  }
  expect(canShowSnow(["(auth)", "player"], false)).toBe(false);
  expect(canShowSnow(["(auth)", "player", "direct-player"], false)).toBe(false);
});
