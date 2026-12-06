# 0014. Make the download page explainer clip with Remotion, kept in video/explainer

Date: 2026-12-05

## Status

Accepted

## Context

The download page needs a short clip of the real app. The clip has to be remade when the app changes, so the footage and the edit must be reproducible, not a one-off screen recording.

## Decision

- `video/explainer/` holds a Remotion 4 project and a capture script. It installs on its own (`pnpm install --ignore-workspace`), so the app's `package.json` and lockfile do not change and the app ships no Remotion code.
- `capture/capture.mjs` runs the built app with a throwaway `--user-data-dir` under the system temp folder and drives it over the Chrome DevTools Protocol. It refuses any other data folder and deletes the scratch folder when it ends. The key it needs (`OPENROUTER_API_KEY`) is written only into that scratch folder, so the clip shows the model's own interviewer, scoring and tutor words with nothing stubbed.
- The rendered clip, `docs/media/explainer.mp4` (1920x1080, 30 fps, H.264, silent, captions in the picture), and its poster `docs/media/explainer-poster.jpg` are committed. The page serves them from the repository with `preload="none"`, so nothing downloads until someone presses play. The screenshots the capture writes are not committed.
- Remotion is free for individuals and companies of up to three people. A larger company needs a paid licence. This repository is a solo open-source project, so it qualifies; anyone who forks it into a larger company and re-renders needs to check the Remotion licence first.

Deferred: sound, a dark-theme clip, other languages, a video host.

## Consequences

A remake is `pnpm run build`, the capture, then `pnpm run render` in `video/explainer/`. Each re-rendered clip adds about 3 MB to git history, so remake it only when the app's look changes. The captured interview is whatever the model says that day, so the hire call can differ between captures.
