# 0001. Record architecture decisions

Date: 2026-12-03

## Status

Accepted

## Context

Decisions so far live in commit messages, `AGENTS.md` and `CLAUDE.md`. Those two files already disagree with the code in places (the stated Electron version, the old `src/recorder/` paths), so they are a poor record of why things are the way they are. Agents and people both need a place to look before undoing a choice.

## Decision

Keep architecture decision records in `docs/adr/`, in the format and with the triggers in `docs/adr/README.md`. A node test checks that numbers are unique and every record is in the index.

Deferred: whether to move research spikes and specs next to them, as plannotator does with `adr/research/` and `adr/specs/`.

## Consequences

- A change that hits a trigger in the README carries its record in the same commit.
- Records 0002 to 0004 were written after the fact from the code and commit history; their context is reconstructed, not remembered.
