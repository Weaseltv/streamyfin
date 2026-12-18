import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useLocalSearchParams } from "expo-router";
import { useRef } from "react";
import { type TappedCardPage, tappedCardFor } from "@/utils/tappedCard";

type TakenCard = {
  page: TappedCardPage;
  id: string | undefined;
  card: string | undefined;
  value: BaseItemDto | undefined;
};

/**
 * The card whose tap opened this page, for the page to draw from until its
 * own details arrive. Undefined when the page was reached any other way, when
 * the page has since moved on to another id without a matching `card` param,
 * and whenever `enabled` is false (TV, offline pages).
 *
 * Taken once per `(page, id, card)` tuple and kept stable across re-renders
 * (even if the 8-entry LRU later evicts it), while reacting synchronously when
 * `id` or `card` updates in place via `router.setParams` (e.g., switching
 * episodes in `SeasonEpisodesCarousel`). It is for display: see
 * `utils/tappedCard.ts`.
 */
export function useTappedCard(
  page: TappedCardPage,
  id: string | undefined,
  enabled: boolean,
): BaseItemDto | undefined {
  const { card } = useLocalSearchParams<{ card?: string | string[] }>();
  const cardParam = Array.isArray(card) ? card[0] : card;
  const takenRef = useRef<TakenCard | null>(null);

  if (!enabled) return undefined;

  if (
    !takenRef.current ||
    takenRef.current.page !== page ||
    takenRef.current.id !== id ||
    takenRef.current.card !== cardParam
  ) {
    takenRef.current = {
      page,
      id,
      card: cardParam,
      value: tappedCardFor(page, id, cardParam),
    };
  }

  const taken = takenRef.current.value;
  return taken && taken.Id === id && cardParam === id ? taken : undefined;
}
