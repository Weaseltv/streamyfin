import { expect, test } from "bun:test";
import en from "../../translations/en.json";

// The repository's i18n check covers missing and unused request_status keys.
test("request status placeholders match the values the logic passes", () => {
  const { status, detail, progress, submission } = en.request_status;
  expect(status.downloading_percent).toContain("{{percent}}");
  expect(detail.with_last_known).toContain("{{detail}}");
  expect(progress.episodes_out).toContain("{{aired}}");
  expect(submission.not_authorized).toContain("{{status}}");
});
