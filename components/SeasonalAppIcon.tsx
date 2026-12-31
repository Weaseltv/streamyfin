import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { useChristmas } from "@/components/common/Christmas";
import { AppIcon } from "@/modules/app-icon";
import { useNativePlayer } from "@/providers/NativePlayerProvider";
import { startupReadySessionAtom } from "@/utils/atoms/startupReady";
import { writeErrorLog } from "@/utils/log";
import { createSeasonalAppIcon } from "@/utils/seasonalAppIcon";
import { isPlayerRouteAtom } from "@/utils/snowfallTransition";

const SETTLE_MS = 2_000;
// Home reports when it is ready. Signed out or offline it may never do so.
const STARTUP_FALLBACK_MS = 8_000;
const WAIT_MS = 5_000;

const seasonalIcon =
  AppIcon &&
  createSeasonalAppIcon(AppIcon, (error) =>
    writeErrorLog("The app icon could not be changed", String(error)),
  );

/** iPhone and iPad: the Christmas icon in December, the regular one after. */
export function SeasonalAppIcon() {
  // Follows the date while the app stays open.
  const christmas = useChristmas();
  const startupReady = useAtomValue(startupReadySessionAtom) !== null;
  const isPlayerRoute = useAtomValue(isPlayerRouteAtom);
  const videoOpen = useNativePlayer().isActive || isPlayerRoute;
  const [inFront, setInFront] = useState(AppState.currentState === "active");

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setInFront(state === "active");
      // Not on "inactive": iOS's own message or a permission question can
      // cause that, and a failed change must not be repeated because of it.
      if (state === "background") seasonalIcon?.allowRetry();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!seasonalIcon || !inFront || videoOpen) return;
    let stopped = false;
    let timer = setTimeout(
      update,
      startupReady ? SETTLE_MS : STARTUP_FALLBACK_MS,
    );
    async function update() {
      const done = await seasonalIcon?.update(() => stopped);
      if (!done && !stopped) timer = setTimeout(update, WAIT_MS);
    }
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [christmas, startupReady, inFront, videoOpen]);

  return null;
}
