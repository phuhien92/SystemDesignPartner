# 0004. Glass face logo, app icon rendered by Electron

Date: 2026-12-03

## Status

Accepted

## Context

The cube mark was replaced by a friendly face: two frosted rounded squares 45 degrees apart with paper eyes, on an ink gradient tile. The old Python icon renderer could not draw gradients or translucent fills. The design system bans gradients and glow in the app.

## Decision

`scripts/make-logo.mjs` is the only source of the logo geometry and writes `docs/logo.svg` (48 px and up) and `docs/logo-small.svg` (16 to 32 px). `scripts/render-icon.mjs` (`npm run icon`) draws the app icon with Electron's own Chromium, so the icon is exactly what a browser draws. The gradient, glow and glass are an exception for the logo files only. The brief and what the mark must not copy are in `docs/design-notes/logo.md`.

Deferred: a professional trademark check, and checking the icon in a real macOS Dock and Windows taskbar.

## Consequences

- `npm run icon`, and every `pack:*` and `dist:*` script, needs a display and a non-root user. A headless Linux box needs `xvfb-run` and, as root, `--no-sandbox`; the tests add both, the npm script does not.
- The icon tests start Electron, so they are slower than the rest of the node tests.
