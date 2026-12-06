# Explainer clip

Source of `docs/media/explainer.mp4` and its poster. See `docs/adr/0014-explainer-clip-made-with-remotion.md`.

```
pnpm run build                                   # at the repository root
cd video/explainer && pnpm install --ignore-workspace
OPENROUTER_API_KEY=... pnpm run capture          # writes public/frames, in a scratch data folder
pnpm run render && pnpm run poster               # out/explainer.mp4, out/explainer-poster.jpg
```

Copy the two files in `out/` to `docs/media/`. A capture is one real interview on the model, so allow up to 15 minutes.
