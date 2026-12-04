Dr. Unslopovich's diagnosis
Verdict: Start a practice prefilled the sample cleanly, and scoping the practice palette onto the portaled dialog made its muted hints actually read as secondary text instead of full-strength body copy.
Stack: Electron 32 desktop app, React 18, vanilla CSS. Profile: web app with source.
Reviewed: The Start a practice dialog from the running built app in light and dark at 1280 x 860, with an empty data folder (new user, no keys) and after saving one practice (returning user). Task: start a first practice immediately, or replace the sample question. Detector: `node scripts/detect.js src/features/interviews/ui/StartPracticeDialog.tsx src/styles.css --platform web --json`, 0 hits in the dialog or added rules; `dom-probe.js` on `.practice-dialog` in light and dark: 0 contrast failures, 0 missing names, 0 clipped elements, 0 horizontal overflow.
Score: 23/24 Discharged  Task path 4 · Truth 4 · Native fit 4 · States 4 · Access 3 · Specificity 4
Performance: Not profiled. The change adds one static constant and one effect on dialog open.

Treated
- `src/styles.css` `.practice-dialog` renders in a Radix portal outside `.practice-layer`, so `--practice-text-muted` was unset inside the dialog and `.practice-muted` fell back to primary foreground text. Adding `.practice-dialog` to the practice palette rule gives the new sample note and existing key hints the secondary text role in both light and dark.
- `src/features/interviews/ui/StartPracticeDialog.tsx` Linked the sample note (`11px`, weight `400`, `8px` below the textarea vs `18px` to the next field) to the Question textarea with `aria-describedby` so the field keeps its `Question` label while screen readers also hear that the text is a replaceable sample.

Minor
- Native radio inputs inside `.practice-radio` measure 13x13 px on their `<input>` box (`dom-probe.js`), though their enclosing `<label class="practice-radio">` widens the click target across the text. Pre-existing; left alone.

Worth keeping
- Zero clicks before Start for someone trying the app without API keys, while returning users keep an empty Question box and typed or generated text is never overwritten.

Not checked
- No 200% zoom and no screen reader pass.
- Performance not profiled.
