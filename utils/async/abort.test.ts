import { expect, test } from "bun:test";
import { AbortController as NativeAbortController } from "abort-controller/dist/abort-controller";
import { assertNotAborted } from "./abort";

function abortReason(signal: AbortSignal, reason?: unknown) {
  try {
    assertNotAborted(signal, reason);
  } catch (error) {
    return error;
  }
  throw new Error("Expected an aborted signal to throw");
}

test("phone signals without a reason produce an abort and native errors retain their identity", () => {
  const phone = new NativeAbortController();
  phone.abort();
  expect(abortReason(phone.signal as unknown as AbortSignal)).toMatchObject({
    name: "AbortError",
  });
  const native = new AbortController();
  native.abort();
  expect(abortReason(native.signal)).toBe(native.signal.reason);
});

test("an explicit preparation timeout takes precedence over cancellation", () => {
  const controller = new AbortController();
  controller.abort();
  const timeout = new Error("download_preparation_timeout");
  expect(abortReason(controller.signal, timeout)).toBe(timeout);
  expect(timeout.name).toBe("Error");
});
