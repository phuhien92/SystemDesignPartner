# 0006. The tutor answers on the OpenRouter key and keeps conversations in memory

Date: 2026-12-02

## Status

Accepted

## Context

The tutor beside an interview's feedback and replay sends that interview's record (question, level, transcript, drawing timeline and final scene) and its feedback to a model with each question. It needs a provider and a model, and its conversations could be saved beside the recording or kept only while the app is open.

## Decision

The tutor calls `chatCompletion()` on the OpenRouter key with the Smart Model, the same key and model that wrote the feedback it explains, and sends the same record the Judge reads. It never uses the ChatGPT plan, which stays scoped to typed interviewer replies (0003), and never falls back to another provider. With no OpenRouter key the panel says so and links to Settings.

Conversations are kept in memory, one per interview, and are gone when the app closes. Nothing is written under `userData`, so no storage format changes.

Deferred: saving conversations with the recording, a separate tutor model setting, and putting the tutor on the ChatGPT plan.

## Consequences

- Each question resends the whole record, so a long interview costs more per question on a paid model.
- A user who wants to keep an answer has to copy it before closing the app; each answer has a Copy answer button that keeps its source links.
