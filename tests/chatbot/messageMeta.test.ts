import { test } from "node:test";
import { strict as assert } from "node:assert";
import { formatMessageMeta } from "../../src/shared/components/chat/messageMeta.ts";

test("approved shared-message plan joins the speaker and voice or replay detail", () => {
  assert.equal(formatMessageMeta("You", "voice"), "You · voice");
  assert.equal(formatMessageMeta("You", "at 3:05 in the replay"), "You · at 3:05 in the replay");
  assert.equal(formatMessageMeta("Interviewer"), "Interviewer");
});
