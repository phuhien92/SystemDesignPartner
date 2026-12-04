# 0009. The tutor runs on Keen's Chat component

Date: 2026-12-04

## Status

Accepted

## Context

[0005](0005-keen-design-system-stylesheet.md) took only Keen's stylesheet and deferred using its React components. Keen v0.2.0 now ships `Chat`: a message list, a box that grows to six lines, Stop, Retry, a live region for screen readers, and slots for a header, an empty state, a notice, message content, message actions and a leading control. The tutor's message list and composer were app code, and the interviewer chat's typed mode has its own copy of the message parts.

## Decision

- **Tutor on `Chat`.** `src/features/tutor/ui/TutorPanel.tsx` keeps the window (dock, expand, minimize bar, header buttons) and puts Keen's `Chat` inside it. The header buttons go in the `header` slot, the welcome in `empty`, the missing-key notice in `notice`, links and Sources in `content`, Copy answer in `actions`. The package is imported from `@keen/design-system/react`; the pinned tarball is now the v0.2.0 release file.
- **Today's look through tokens.** `src/styles.css` sets Keen's chat tokens beside the ink block: 6px radius, 13px body, 11px names, a pale box for what you say, no box for replies, and red error text. Messages show their names (`showNames`).
- **The conversation still outlives the panel.** `useTutor` keeps each interview's messages and status. `Chat` cancels its request when its panel unmounts, which is not a Stop, so `useTutor` runs the request on its own signal and records the answer in the conversation it was asked in. Only a cancel while the panel shows the conversation stops the request.
- **Stop cancels the request.** `chatCompletion` takes an outside `AbortSignal`. On the ChatGPT plan route (the interviewer chat) the request runs in the main process, so Stop there will only ignore the reply.
- **Replies arrive whole.** The adapter yields the answer as one chunk. Word-by-word streaming is a later change.

## The interviewer chat's typed mode

The same `Chat` now runs the interviewer chat's typed mode in `src/widgets/ChatbotPanel/`, and `src/shared/components/chat/` is gone.

- **Kept mounted, hidden.** `Chat` cancels its request when it unmounts, so the panel keeps it mounted and hides it while the chat is closed or in Speak. A reply still on its way reaches the conversation. It starts over only when the log is replaced from outside (a practice begins, a saved draft is restored), through `logVersion` in the chatbot state.
- **One turn per ask.** `useChatbotProcess.askTurn` runs a typed or dictated turn from `Chat`'s adapter, logs the candidate's turn once, and throws a failure so `Chat` shows it with Try again. Try again asks the same question over without logging it again; a reply that Stop dropped never joins the transcript.
- **Features kept.** The mic is in the leading slot and a dictation goes through `Chat` labelled "voice"; one that finishes while a reply runs is kept as the next turn. The ChatGPT plan note, Manage usage and the live dictation text sit in the notice slot, and `disabled` holds typing and the mic while the practice ends, keeping a draft.
- **Changed.** A typed message no longer carries a "· text" label, since `Chat` sends it without a detail.

## Consequences

- Install still needs github.com reachable; upgrading Keen means changing the tarball URL and running `pnpm install`.
- The tutor gains Stop (Escape stops too), a box that grows to six lines, and a welcome that shows only before the first question.
- `Chat` takes a typed question without a detail line, so in the replay the panel takes over Enter and the send button and sends through `Chat`'s handle, to keep "You · at 21:25 in the replay".
- A Keen release that renames a chat token or class brings its default look back into the tutor; check the tutor in both themes after each upgrade.
