# Design system

SystemDesignPartner is a desk tool for system design interview practice. The canvas is the product. Everything around it is quiet.

`src/styles.css` still contains the old gradient, Inter, blur, and glow. Do not copy those. Do not restyle existing screens unless the task asks for it. New and changed UI follows this file.

## Color

Use the roles in `:root` and `:root[data-theme="light"]`. Dark is its own palette, not an inversion of light.

| Role | Light | Dark | Use |
|---|---|---|---|
| background | `hsl(240 20% 96%)` | `hsl(0 0% 7%)` | the window |
| surface | `#fff` | `hsl(240 8% 15%)` | dialogs, selected rows |
| text | `hsl(240 8% 12%)` | `hsl(240 10% 90%)` | |
| secondary text | `hsl(240 5% 42%)` | `hsl(240 6% 76%)` | one line of meta, never a second title |
| accent | `#1B3A36` | `#D5E4DF` | selection, the focus ring, the brand mark |
| recording | `#fa5252` | `#fa5252` | recording only, with the timer or the word Recording |
| destructive | the existing `--destructive` | the existing `--destructive` | delete and errors |

One accent, called ink. It is a deep blue-green, the color of old drafting ink, not a bright green and not a blue link. Color marks state: selected, recording, destructive. It does not decorate headings, buttons, or icons.

The mark is the same linked nodes: field `#1B3A36`, stroke `#3E6B64`, second node `#D5E4DF`. No purple anywhere, including the logo.

Do not add a gradient, gradient text, a glow shadow, `backdrop-filter`, a tinted square behind an icon, or a colored dot with no word.

## Type

- Family: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`. Do not load Inter or a second family.
- Weights: 400 and 600.
- Sizes: 11px meta, 12px list rows, 13px controls, 14px the window title.
- Sentence case. Tabular numbers on the timer.
- No tracked capitals and no uppercase section labels.

## Space, radius, motion

- Space comes from 4, 8, 12, 16, 24. Related items sit closer than unrelated ones. Rows of one kind share a height (44px in the sidebar).
- Radius is 6px on controls. Bars on the window edge stay square. A full circle is only the speak orb and the recording mark.
- Motion is 150ms on `background-color`, `border-color`, `color`, or `opacity`. Hover does not scale, slide, or lift a control. Anything that moves is listed in the existing `prefers-reduced-motion` block, including the speak orb.

## Controls

- An action is a `button`. A destination outside the view is a link.
- An icon-only button has an `aria-label`. `title` can repeat it. `title` is not the name.
- Shared buttons and inputs keep the 2px accent focus ring at `src/styles.css` (`.ui-button:focus-visible`). A new control gets that ring. `outline: none` needs a visible replacement.
- One primary action in a dialog. The toolbar keeps Record, Pause, Stop, Judge, theme, and New question where they are.
- New question is not a sparkle icon.
- Canvases and recordings are rows, not cards.
- An error names the cause and the next step. An empty list says what is missing and what to do. A failed load is not an empty list.
- Placeholder text is a hint. The field has a label.
