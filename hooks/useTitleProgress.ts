import { useIsFocused } from "expo-router";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppState } from "react-native";
import { useNetworkStatus } from "@/providers/NetworkStatusProvider";
import {
  requestProgressAtom,
  requestQueueAtom,
  titleReadersAtom,
} from "@/utils/atoms/requestStatus";
import { storage } from "@/utils/mmkv";
import { deviceRowFormat } from "@/utils/requestStatus/format";
import { getCachedRowMetadata } from "@/utils/requestStatus/rowMetadataCache";
import { TITLE_TTL, type TitleClient } from "@/utils/requestStatus/titleClient";
import {
  liveTitles,
  progressForTitle,
  type TitleItem,
  type TitleKey,
  type TitleProgress,
  titleStatus,
  titlesToRead,
} from "@/utils/requestStatus/titleProgress";

/** The date My Requests shows when the service has none, so the badge agrees with the row. */
const cachedMovieDay = (tmdbId: number) =>
  getCachedRowMetadata(storage, "movie", tmdbId)?.availabilityDay;

type Answers = Map<TitleKey, TitleProgress>;

/** One subscription for the whole result set, including both rails of a search. */
export function useTitleProgress(
  items: readonly (TitleItem | undefined)[],
  mode: "grid" | "detail" = "grid",
) {
  const queue = useAtomValue(requestQueueAtom);
  const progress = useAtomValue(requestProgressAtom);
  const setReaders = useSetAtom(titleReadersAtom);
  const focused = useIsFocused();
  const { isConnected } = useNetworkStatus();
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    return () => sub.remove();
  }, []);
  const verified =
    queue.verified &&
    queue.pinned &&
    queue.phase === "ready" &&
    queue.scopeKey === progress.scopeKey &&
    queue.seerrUserId === progress.seerrUserId;
  const live = useMemo(
    () =>
      verified
        ? liveTitles(
            queue.items,
            progress.records,
            progress.seerrUserId,
            progress.transportStale,
            cachedMovieDay,
          )
        : new Map<TitleKey, TitleProgress>(),
    [
      verified,
      queue.items,
      progress.records,
      progress.seerrUserId,
      progress.transportStale,
    ],
  );

  // The key is stable across queue updates and inline arrays from the screen.
  const selection = titlesToRead(items, live).join(",");
  const visible = verified && focused && active && isConnected && !!selection;
  useEffect(() => {
    if (!visible) return;
    setReaders((n) => n + 1);
    return () => setReaders((n) => n - 1);
  }, [visible, setReaders]);

  const client = verified && progress.proof === "held" ? progress.titles : null;
  const [answers, setAnswers] = useState<{
    client: TitleClient;
    values: Answers;
  }>();
  // Returning from the background or another route must not restart the minute early.
  const lastRead = useRef<{
    client: TitleClient;
    key: TitleKey;
    at: number;
  } | null>(null);
  useEffect(() => {
    if (!visible || !client) return;
    const keys = selection.split(",") as TitleKey[];
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (signal.aborted || AppState.currentState !== "active") return;
      if (mode === "grid") {
        const values = await client.batch(keys);
        if (!signal.aborted) setAnswers({ client, values });
        return;
      }
      const key = keys[0];
      const last = lastRead.current;
      const delay =
        last?.client === client && last.key === key
          ? last.at + TITLE_TTL - Date.now()
          : 0;
      if (delay > 0) {
        timer = setTimeout(refresh, delay);
        return;
      }
      lastRead.current = { client, key, at: Date.now() };
      const value = await client.detail(key, signal);
      if (signal.aborted) return;
      setAnswers({ client, values: new Map(value ? [[key, value]] : []) });
      timer = setTimeout(refresh, TITLE_TTL);
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [visible, client, selection, mode]);

  return useCallback(
    (item?: TitleItem) =>
      progressForTitle(
        item,
        live,
        answers?.client === client ? answers.values : undefined,
      ),
    [live, answers, client],
  );
}

export function useTitleStatus(
  progress: TitleProgress | undefined,
  canRequest: boolean,
) {
  const { t } = useTranslation();
  return (
    progress &&
    titleStatus(progress, canRequest, t, deviceRowFormat(), Date.now())
  );
}
