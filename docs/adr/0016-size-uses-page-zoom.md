# 0016. Size uses Electron's page zoom

Date: 2026-12-06

## Status

Accepted

## Context

The interface text is small and nothing in the app makes it larger. The View menu's built-in zoom already scales the page with ⌘+ and ⌘−, but it is not remembered across launches. Larger sizes are tried in a drawing test at 150%:

- Electron's page zoom (`webContents.setZoomFactor`) put a box under the pointer.
- CSS `zoom` on the page drew the box about 1.5 times too far away and blurred the canvas.
- Scaling the board back inside a zoomed page shrank the canvas to two thirds, and boxes landed off the pointer.

## Decision

- **Size is the page zoom.** Settings, Appearance offers 100%, 110%, 125% and 150%, defaulting to 100%. Picking one applies and saves at once; Cancel does not undo it.
- **Stored in `settings.json` as `size`.** A missing or invalid value reads as 100. The main process owns it: `settings:save` writes the stored size, never the form's copy. The new channel is `window:set-size`, with `window:size-changed` sent back so an open Settings follows the keys.
- **Keys through the View menu.** Zoom In (⌘+, ⌘=, ⌘⇧=), Zoom Out (⌘−) and Actual Size (⌘0) replace the built-in zoom roles. Excalidraw handles the same keys while the board has focus, so there they zoom the drawing and a key the page handles never reaches the menu.
- **No flash on launch.** The window is created with `webPreferences.zoomFactor` and applies it again on `did-finish-load`.
- **Narrow layout.** At 920 CSS px or less the top bar wraps to 118px. The dashboard, feedback and replay screens and the interview bar start below it.

Deferred: text-only scaling, other sizes, a size per screen, and keeping the board's full layout at 125% and above (Excalidraw switches to its compact layout under 730 px).

## Consequences

- The board is smaller in CSS pixels at larger sizes, and at 125% and above Excalidraw hides its own zoom buttons, so the keys matter there.
- Recordings and replays work in board units, so they do not change.
