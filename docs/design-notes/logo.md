# Logo: friendly interviewer face

Date: 2026-12-03. Source: two reference logos shared as screenshots in chat on 2026-12-03 (a purple chat-bubble ghost with two rectangular eyes, and the "Juno" app's glass star blob with two eyes). They are not stored here; build from this brief, never from them.

What we want from them: the partner should feel like someone across the table, a friendly face, not a diagram.

| In the reference | Keep (the principle) | Leave (the expression) | Ours instead |
|---|---|---|---|
| Two-eyed face on an assistant | The partner has a presence and feels approachable | Rectangular-eye ghost, googly eyes | Eyes are two component boxes from our diagram language, one outlined, one filled |
| Speech-bubble outline with side notches | A hint of conversation | Bubble silhouette and tails | The rounded ink tile is the head; no bubble |
| Wavy star blob in glass layers | A soft, friendly outline | Star blob, overlapping glass, blur | Rounded-box geometry, flat strokes |
| Purple gradient and glow | One confident brand colour | Purple, gradients, glow | Ink `#1B3A36` with `#D5E4DF` and paper `#F4F8F7`, flat |
| Pupils glancing sideways | A sense of attention and life | Eye shapes and the glance | A connector brow or tilted node; a blink only in a README animation |
| The names | — | "Juno" and any likeness | SystemDesignPartner only |

## Brief (first round, superseded)

This was the first brief. The shipped mark follows the Decision section at the end, which replaces it; `scripts/create-icon.py` is gone and `scripts/make-logo.mjs` draws the mark now.

A quiet, attentive interviewer face built from a system diagram. The head is the rounded ink tile. The eyes are small component boxes, one outlined (you) and one filled in paper (the partner); one connector line reads as a thoughtful brow, so the face looks curious, never cartoonish. Flat ink and mint at the house stroke weight (1.35 on the 32-unit grid), readable at 16 px, and drawable in the subset `scripts/create-icon.py` reads. Deliberately different from both references: no bubble or blob outline, no pupils, no gradient. The character comes from diagram parts, not a mascot body.

## Reference 3: a letter with a face in it (2026-12-03)

Source: a screenshot shared in chat on 2026-12-03 of a lowercase "a" in a teal-to-purple gradient whose counter is a white face with two dot eyes and a small drop on top. The ask: something that reads as D + AI.

| In the reference | Keep (the principle) | Leave (the expression) | Ours instead |
|---|---|---|---|
| Letter whose counter is a face | A letter that is also a character | Lowercase "a", and any round bowl with a stem on the right (a lowercase "d" would be the same mark) | Capital D, drawn in our diagram strokes |
| White face disc, two dot eyes | Eyes give it life | The disc, the dot pair, the drop on top | Eyes from our component boxes or spectacles |
| Teal-to-purple gradient | — | Gradient, purple | Flat ink and mint |

Brief addition: a capital D, drawn like the house strokes, whose inside holds the friendly face, so the letter carries the "Design" and the face carries the "AI partner". Deliberately different: capital D (straight stem on the left, not a round bowl with a stem on the right), no filled face disc, no drop, no gradient.

## Juno, second look (2026-12-03)

The user likes two things in Juno: the soft shape made of overlapping layers, and the lively eyes that glance to one side. Keep both as principles. Ours: overlapping rounded component boxes whose overlap is visible as flat lines, and box eyes with a pupil set to one side. Leave: the eight-point star made of a square and a rotated square, round googly eyes, glass, purple.

## Decision (2026-12-03)

Chosen: the square-over-square glass face with a fuller outward curve, in ink green ("Option 1 · Fuller cute curve"). Geometry lives in `scripts/make-logo.mjs`, which writes `docs/logo.svg` (48 px and up) and `docs/logo-small.svg` (16 to 32 px).

- Why this shape: it keeps the soft, layered, lively feel the user liked in Juno, in our ink palette, with box eyes and sides that bow out.
- What we deliberately did not do: Juno's whole-side inward (concave) curve. With two layers at 45 degrees, glass, a dark-to-light backdrop and glancing eyes already shared, concave sides would make it Juno's logo in green. Do not add them in a later tweak.
- Open item: get a professional trademark check before a public launch; the mark sits close to Juno in feel.
- The design system allows the gradient, glow and glass for the logo files only (`.unslop-anything/design-system.md`, Color section).
