# 0006. Score interviews with a voted yes/no checklist, not a model's free scores

Date: 2026-12-03

## Status

Accepted

## Context

At End the app made one model call that wrote eight scores from 1 to 5, an overall score and the hire call, all in the model's own words. Research on interview raters and on AI judges (SYST-51) points the same way: one output scoring many qualities blurs them, reruns of one judge disagree with each other, and a formula over specific ratings beats a holistic call. The judge also never saw which box connects to which, because the prompt kept only shape counts and label words.

## Decision

- **Board as connections.** The prompt lists each box with its label and each arrow as `from -> to` from the arrow's two saved ends. The question text on the board is left out. A timeline over 200 events keeps the first and last 50 and summarizes the middle every five minutes.
- **Checklist, not scores.** Forty yes/no checks, five per dimension, each answered with a quote and a mm:ss time, or "not seen". A "met" with no quote counts as not seen. A check passed only after an interviewer hint counts half. The model writes no score and no hire call. The level is not shown to these runs.
- **Three runs, 2-of-3 vote.** The Judge model runs the checklist three times at once. A check passes when more than half of the runs that answered say so. A failed run is left out and lowers confidence.
- **Written rules in code.** Five checks map to a 1 to 5 score (`scoreDimension`); the level's rule (`HIRE_RULE`) turns the eight scores into the hire call; confidence comes from how many checks the runs split on.
- **A fourth call writes the feedback** (summary, takeaways, what to change, what to keep) around the settled result. Any score or hire call it volunteers is ignored.
- **Saved format.** A version 2 interview report gains `checks` (each check's vote, quote and time) and `runs`, and its `rubricVersion` becomes "2". Reports saved with rubric version "1" have neither field and still open: both are optional and `assertDisplayableFeedback` does not require them.
- **Reference interviews** in `tests/interviews/reference/` carry hand-set expected checks and hire calls. `pnpm run judge:consistency` runs them against the real model on request only.

Deferred: a picture of the board, a panel of different model families, and whether the checklist agrees better with human interviewers (no human-scored interviews exist yet). Thresholds in `HIRE_RULE` and the 0.5 hint weight are first values to tune with the consistency script.

## Consequences

- An interview now costs four model calls instead of one, three of them in parallel. On the free default model this can meet rate limits; a failed run is tolerated, three failures are an error with Try again.
- Scores move in whole steps of the check count, so one check can change a dimension by a point.
- Old and new reports are not strictly comparable: the rubric version is saved so they can be told apart.
- Changing a check's meaning, the mapping or `HIRE_RULE` should bump `RUBRIC_VERSION` and re-run the consistency script.
