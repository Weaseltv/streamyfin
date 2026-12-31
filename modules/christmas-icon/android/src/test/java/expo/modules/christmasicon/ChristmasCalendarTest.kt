package expo.modules.christmasicon

import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private val NEW_YORK = ZoneId.of("America/New_York")

private fun at(text: String, zone: ZoneId = NEW_YORK): ZonedDateTime =
  java.time.LocalDateTime.parse(text).atZone(zone)

class ChristmasCalendarTest {
  @Test
  fun `the Christmas icon is for the whole of December, every year`() {
    for (year in 2026..2028) {
      assertFalse(isChristmas(at("$year-11-30T23:59:59.999")))
      assertTrue(isChristmas(at("$year-12-01T00:00:00")))
      assertTrue(isChristmas(at("$year-12-31T23:59:59.999")))
      assertFalse(isChristmas(at("${year + 1}-01-01T00:00:00")))
      assertFalse(isChristmas(at("$year-07-15T12:00:00")))
    }
  }

  @Test
  fun `the next change is the start of the next December 1 or January 1`() {
    assertEquals(at("2027-01-01T00:00:00"), nextIconChange(at("2026-12-31T03:30:00")))
    assertEquals(at("2027-01-01T00:00:00"), nextIconChange(at("2026-12-01T00:00:00")))
    assertEquals(at("2027-12-01T00:00:00"), nextIconChange(at("2027-01-01T00:00:00")))
    assertEquals(at("2027-12-01T00:00:00"), nextIconChange(at("2027-11-30T23:59:59.999")))
  }

  @Test
  fun `the phone's own time zone decides`() {
    val instant = at("2026-12-31T20:00:00").toInstant()
    val sydney = instant.atZone(ZoneId.of("Australia/Sydney"))
    assertTrue(isChristmas(instant.atZone(NEW_YORK)))
    assertFalse(isChristmas(sydney))
    assertEquals(at("2027-12-01T00:00:00", sydney.zone), nextIconChange(sydney))
  }
}
