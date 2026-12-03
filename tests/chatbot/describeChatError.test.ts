// Intent source: SYST-60 approved part 2 — typed-chat errors say what happened in plain words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeChatError } from "../../src/features/chatbot/lib/describeChatError.ts";

test("a network failure says the connection is the problem", () => {
  assert.equal(
    describeChatError(new TypeError("Failed to fetch")),
    "Could not reach the interviewer. Check your internet connection and try again.",
  );
});

test("the two minute limit says the interviewer was too slow", () => {
  assert.equal(
    describeChatError(new Error("Chat completion timed out after 2 minutes")),
    "The interviewer took too long to answer. Try sending your message again.",
  );
});

test("server statuses hide the raw response body", () => {
  const body = '{"error":{"message":"No auth credentials found"}}';
  assert.equal(
    describeChatError(new Error(`Chat completion failed: 401 ${body}`)),
    "OpenRouter rejected your API key. Check it in Settings.",
  );
  assert.equal(
    describeChatError(new Error("Chat completion failed: 402 {}")),
    "Your OpenRouter account is out of credit. Add credit, then try again.",
  );
  assert.equal(
    describeChatError(new Error("Chat completion failed: 429 slow down")),
    "OpenRouter is busy right now. Wait a moment and send your message again.",
  );
  assert.equal(
    describeChatError(new Error("Chat completion failed: 503 upstream")),
    "OpenRouter had a problem on its side. Try sending your message again.",
  );
});

test("an error that already reads in words is kept, and a non-error gets a fallback", () => {
  assert.equal(describeChatError(new Error("Sign in to ChatGPT first.")), "Sign in to ChatGPT first.");
  assert.equal(describeChatError("boom"), "The interviewer could not answer. Try sending your message again.");
});
