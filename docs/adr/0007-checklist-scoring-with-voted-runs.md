# 0007. Score interviews with a voted yes/no checklist, not a model's free scores

Date: 2026-12-03

## Status

Accepted

## Context

At End the app made one model call that wrote eight scores from 1 to 5, an overall score and the hire call, all in the model's own words. Research on interview raters and on AI judges points the same way: one output scoring many qualities blurs them, reruns of one judge disagree with each other, and a formula over specific ratings beats a holistic call. The judge also never saw which box connects to which, because the prompt kept only shape counts and label words.

## Decision

- **Board as connections.** The prompt lists each box with its label and each arrow as `from -> to` from the arrow's two saved ends. The question text is replaced by a marker only in the element the app put on the board (it has a fixed id that the recorder notes as an event at Start, so it is known even if the question is removed before anything else names it; a recording from before that is read by the free text that began the recording and the history of its edits) and the events recorded on it, however the board wrapped it; what the candidate added stays, and so do their own labels that begin with the same words. A timeline over 200 events keeps the first and last 50 and summarizes the middle every five minutes, quoting up to five typed notes in each span, each with its own recorded time.
- **Checklist, not scores.** Forty yes/no checks, five per dimension, each answered with a quote, or "not seen". A run is used only if it answers every check once with a yes or no. A "met" counts only if its quote is found in the candidate's own words or in exactly the drawing records the prompt shows (the board lines and the timeline events); the question the app wrote is in neither. Matching keeps arrows and math signs and compares whole words and numbers (a number keeps its sign, decimal point and thousands comma), so a reversed arrow, "<" for ">" or "p99 < 2" for "p99 < 200ms" is not the same quote. Its time is that of the recorded occurrence nearest the time the model cited, if within half a minute; a malformed or distant time, or none with several occurrences, shows no time; a quote from the board lines has no recorded moment and shows no time, and the model's own time is never shown. A check passed only after an interviewer hint counts half. The model writes no score and no hire call. The level is not shown to these runs (the coaching call and the tutor do see it), and they run at temperature 0 with instructions to ignore length, jargon and confident tone.
- **Three runs, 2-of-3 vote, two needed.** The Judge model runs the checklist three times at once; typed messages and spoken lines count the same for every check. A check passes when more than half of the runs that answered say so. A failed or malformed run is an empty chair; fewer than two usable runs is an error with Try again.
- **Written rules in code.** None met is 1, otherwise five checks map to 2 to 5 (`scoreDimension`). The overall score is the mean of the eight. The bar is 2.5 for Junior, 3.0 Mid-level, 3.5 Senior, 4.0 Staff (`BAR`): hire needs the overall at least 0.5 over the bar and no core area (Requirements, High-Level Architecture, Tradeoffs, Deep Dives) more than one point under the bar; lean hire needs the bar; lean no hire is up to 0.5 under; lower is no hire. Confidence is high when the three runs' own hire calls agree, medium when they differ by one step, low otherwise, and one step lower when a run failed.
- **A fourth call writes the feedback** (summary, takeaways, what to change, what to keep) around the settled result, and is given the rule's own reason for the hire call (the overall against the bar and any core area that blocked hire). Any score or hire call it volunteers is ignored.
- **Saved format.** A version 2 interview report gains `checks` (each check's vote, quote and time) and `runs` (counts plus every run's own answers, so a minority can be audited), and its `rubricVersion` becomes "2". Reports saved with rubric version "1" have neither field and still open: both are optional and `assertDisplayableFeedback` does not require them.
- **Reference interviews** in `tests/interviews/reference/` are frozen practices with neutral names (hand-edited, with no generator); the hand-set expected checks and hire calls are in `expected.json`, never sent to a model. `pnpm run judge:consistency` (run through `vite-node`, a dev dependency) runs them against the real model on request only and prints per-check agreement, Cohen's kappa and how often the hire call matches. A default run is up to 60 calls before transport retries.
- **Plain recordings** keep the old prompt, board summary and report.

Deferred: a picture of the board, a panel of different model families, and whether the checklist agrees better with human interviewers (no human-scored interviews exist yet). The bars, the 0.5 hint weight and the check-to-score map are first values to tune with the consistency script.

## Consequences

- An interview now costs four model calls instead of one, three of them in parallel. On the free default model this can meet rate limits; a failed run is tolerated, and fewer than two usable runs is an error with Try again.
- Scores move in whole steps of the check count, so one check can change a dimension by a point. Strict answers (every check, a real quote) mean a weak model may fail runs; that shows as a lower confidence or a Try again.
- Old and new reports are not strictly comparable: the rubric version is saved so they can be told apart.
- Changing a check's meaning, the mapping, `BAR` or `CORE_AREAS` should bump `RUBRIC_VERSION` and re-run the consistency script.
