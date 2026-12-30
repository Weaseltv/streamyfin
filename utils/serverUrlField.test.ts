import { afterEach, expect, mock, test } from "bun:test";
import { act, createElement, type ReactNode, useState } from "react";
import type { ServerProbeOutcome } from "@/utils/serverUrl/types";
import { mount } from "./testing/mount";

mock.module("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => children,
}));
let field: { onChangeText(text: string): void; onBlur(): void };
mock.module("@/components/common/Input", () => ({
  Input: (props: typeof field) => {
    field = props;
    return null;
  },
}));
mock.module("@/components/common/ServerUrlStatusText", () => ({
  ServerUrlStatusText: () => null,
}));
mock.module("@/components/common/Text", () => ({ Text: () => null }));
const { ServerUrlField } = await import("@/components/common/ServerUrlField");

const ADDRESS = "http://192.168.0.2:5055";
let app: Awaited<ReturnType<typeof mount>>;
afterEach(() => app.unmount());

test.each([
  ["of another service is not saved", "wrong-service", []],
  ["that does not answer right now is saved", "unreachable", [ADDRESS]],
])("an address %s", async (_, status, expected) => {
  const saved: string[] = [];
  const probe = async () => ({ status }) as ServerProbeOutcome;
  const Screen = () => {
    const [value, onChangeText] = useState("");
    return createElement(ServerUrlField, {
      value,
      onChangeText,
      probe,
      onCommit: (url: string) => saved.push(url),
    });
  };
  app = await mount(createElement(Screen));
  await act(async () => field.onChangeText(ADDRESS));
  await act(async () => field.onBlur());
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
  expect(saved).toEqual(expected);
});
