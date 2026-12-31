package expo.modules.christmasicon

import java.time.LocalDate
import java.time.Month
import java.time.ZonedDateTime

/** December on the phone's own calendar, the same rule as utils/christmas.ts. */
internal fun isChristmas(now: ZonedDateTime): Boolean = now.month == Month.DECEMBER

/** The start of the next December 1 or January 1 where the phone is. */
internal fun nextIconChange(now: ZonedDateTime): ZonedDateTime {
  val day = if (isChristmas(now)) LocalDate.of(now.year + 1, 1, 1) else LocalDate.of(now.year, 12, 1)
  return day.atStartOfDay(now.zone)
}
