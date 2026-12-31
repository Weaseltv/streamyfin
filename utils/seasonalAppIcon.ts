import type { AppIconModule } from "@/modules/app-icon";
import { isChristmas } from "@/utils/christmas";

/** The icon set plugins/withChristmasAppIcon.ts adds to the iPhone app. */
export const CHRISTMAS_ICON = "ChristmasIcon";

/** The Christmas icon in December, the regular one (null) in other months. */
export const iconForDate = (now: Date) =>
  isChristmas(now) ? CHRISTMAS_ICON : null;

/**
 * Keeps the app's icon in step with the month. iOS shows a message for every
 * change, so an icon is tried once each time the app comes to the front.
 */
export function createSeasonalAppIcon(
  native: AppIconModule,
  onError: (error: unknown) => void,
) {
  let tried: string | null | undefined;
  return {
    /** The app left the screen: the next time in front may try again. */
    allowRetry() {
      tried = undefined;
    },
    /**
     * False when the change has to wait for something else on the screen.
     * `blocked` is asked last, because a video can open in the meantime.
     */
    async update(blocked: () => boolean): Promise<boolean> {
      try {
        const { supported, current, clear } = await native.getStatus();
        const wanted = iconForDate(new Date());
        if (!supported || (current ?? null) === wanted || tried === wanted)
          return true;
        if (!clear || blocked()) return false;
        tried = wanted;
        await native.setIcon(wanted);
      } catch (error) {
        onError(error);
      }
      return true;
    },
  };
}
