# Contributing

Thanks for helping. This is a small project, so keep changes focused.

1. Fork, then branch from `main`.
2. `pnpm install`, then `pnpm run dev` to run the app. Node 22.6+ and pnpm 10 are required.
3. Before opening a pull request, run `pnpm run typecheck` and `pnpm test`.
4. Add a release note: a file under `release-notes/changes/` that says what changed for a person, or an exclusion that says why nobody would notice. `docs/release-notes.md` has the format. CI refuses a pull request with neither; Dependabot updates and the release pull request opened by release-please are exempt.
5. Fill in the pull request template, including what you verified by hand.

Read `AGENTS.md` for the project's structure and rules, and `.unslop-anything/design-system.md` before changing the UI. A change that adds a dependency or an AI provider route, changes IPC or a storage format, or bumps the recording `schemaVersion` needs a decision record in `docs/adr/`.

By contributing you agree that your work is released under the MIT licence in `LICENSE`.
