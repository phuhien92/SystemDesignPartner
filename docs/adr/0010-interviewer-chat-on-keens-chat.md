# 0010. The interviewer chat's typed mode runs on Keen's Chat component

Date: 2026-12-04

## Status

Accepted

## Context

[0009](0009-tutor-on-keens-chat.md) moved the tutor onto Keen's `Chat` and deferred the interviewer chat's typed mode and the deletion of `src/shared/components/chat/`. The typed mode still drew its own message list and composer from those parts, and had no Stop or Try again.

## Decision

- **Typed mode on `Chat`.** `src/widgets/ChatbotPanel/ChatbotPanel.tsx` keeps the panel (header, mode toggle, question bar, Speak) and puts `Chat` inside it. The header and question bar go in the `header` slot, the welcome in `empty`, the mic in `leading`, and the ChatGPT plan note, Manage usage, a failed dictation and the live dictation text in `notice`. `src/shared/components/chat/` and its test are deleted.
- **Kept mounted, hidden.** `Chat` cancels its request when it unmounts, so the panel keeps it mounted and hides it while the chat is closed or in Speak. A reply still on its way reaches the conversation. `Chat` starts over only when the log is replaced from outside (a practice begins, a saved draft is restored), through `logVersion` in the chatbot state.
- **One turn per ask.** `useChatbotProcess.askTurn` runs a typed or dictated turn from `Chat`'s adapter and logs the candidate's turn once. A failure, including an empty reply, is thrown so `Chat` shows it with Try again. Try again resends the first attempt's payload and logs nothing new, even when a dictation joined the log meanwhile.
- **Stop is inert afterwards.** A stopped or superseded turn changes no state when it finishes, so it cannot clear a newer turn's failure or Try again. On the ChatGPT plan route the request runs in the main process, so Stop there only ignores the reply (as in 0009).
- **Dictation goes through `Chat`.** A dictated message is sent labelled "voice"; `Chat` decides whether it can send now, and one that cannot is kept as the next turn.
- **The closing lock.** While a practice ends, `Chat` is disabled and its box is made read-only, so a draft stays and cannot be edited.
- **Typed messages carry no detail.** `Chat` sends them without one, so the "· text" label is gone; dictation shows "· voice".

## Consequences

- The tutor and the interviewer chat share one message list, box and look, set through Keen's tokens in `src/styles.css`.
- A Keen release that renames a chat class brings its default look back into both windows; check both in each theme after an upgrade.
- Replies still arrive whole; word-by-word streaming is a later change.
