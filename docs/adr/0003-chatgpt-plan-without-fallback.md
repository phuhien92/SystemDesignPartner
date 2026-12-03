# 0003. Typed chat on a ChatGPT plan never falls back to OpenRouter

Date: 2026-12-03 (recorded after the fact; shipped in 2d99c02 on 2026-12-02)

## Status

Accepted

## Context

Typed interview replies cost money on an OpenRouter key. Users with an eligible ChatGPT plan can sign in and use that instead. A silent fallback would spend the user's money on the path they chose to avoid.

## Decision

Settings offers a Typed interview billing choice: OpenRouter key (the default) or ChatGPT plan. On the plan, typed replies stream through OpenAI's Responses API from the main process (`electron/chatgptPlan/`). Any refusal or error is shown to the user and never retried on OpenRouter. Tokens stay in the main process in an owner-only `userData/chatgpt-plan.json` and are revoked on Sign out. Judge, question generation and voice keep their own keys.

Deferred: moving judge or question generation onto the plan.

## Consequences

- A plan outage stops typed chat until the user switches billing in Settings, by design.
- Two code paths for typed replies, each with its own tests (Vitest runs the plan flow against a fake OpenAI server).
