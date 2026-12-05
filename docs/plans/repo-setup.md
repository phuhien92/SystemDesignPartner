# Plan: repo setup, borrowed from plannotator

Date: 2026-12-03. Status: everything below is built, including the public-repo list (the repo is public).

Source: a read of https://github.com/backnotprop/plannotator (its `adr/`, `.github/`, `AGENTS.md`, `tests/`). We take the parts that fit a one-person Electron app and leave the rest.

## Step 0: decision records (done in this change)

`docs/adr/` with an index, a template, four records and `tests/adr/adr.test.ts`. Plannotator has ADRs but no index, no template, duplicate numbers and no rule for when to write one; we fix all four.

## Steps, in order

1. **Pick one package manager.** The repo had `package-lock.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml`. Keep pnpm (your choice), delete `package-lock.json`. Must happen before CI, or CI installs a different tree than you do.
2. **One instruction file.** `AGENTS.md` and `CLAUDE.md` overlap and both drift: they say Electron 31, `package.json` has 32, and `CLAUDE.md` still lists `src/recorder/` and `src/chatbot/`, which moved under `src/features/`. Make `AGENTS.md` the source, `CLAUDE.md` a symlink to it (as plannotator does), and fix the stale facts.
3. **Instruction-file guard test.** Like plannotator's `tests/agents-md-size.test.ts`: a size budget, every linked path exists, and the Electron major matches `package.json`. Catches step 2's drift next time.
4. **`pnpm run typecheck`.** `tsc --noEmit` for both tsconfigs, split out of `build` so CI and agents can run it alone.
5. **CI: `.github/workflows/ci.yml`.** On pull request and push to main: `pnpm install --frozen-lockfile`, `pnpm run typecheck`, `pnpm test` under `xvfb-run` (the icon tests start Electron). Plus a gitleaks step, because the app handles API keys and OAuth tokens. Plannotator runs 17 workflows; we need one.
6. **PR template.** `.github/pull_request_template.md` with Summary, Verified, Ran without error, Needs a human, Not run, and a "Decision record" line.
7. **Dependabot.** Weekly, minor and patch grouped, a 7-day cooldown, for npm-registry packages (Dependabot reads the pnpm lockfile) and GitHub Actions. Electron security releases matter.

## Public repo

The repo is public, so `SECURITY.md` (private advisory reporting), a short `CONTRIBUTING.md` and a bug report form are in. Releases are built since then: see `docs/adr/0012-release-with-release-please-and-mac-dmgs.md`.

## Not taking

Dual MIT/Apache licence, semgrep/trivy/zizmor scanning, Renovate on top of Dependabot, Quint formal models, CODEOWNERS. Each is cost without a matching risk at our size.

## Notes from building it

- Step 1: npm was picked first, then reversed at your request. pnpm is the only package manager now, pinned with `packageManager` in `package.json`. The old `pnpm-lock.yaml` was missing `vitest`, so it was regenerated; versions inside the existing ranges may have moved.
- Step 2: `CLAUDE.md` is a symlink. A Windows checkout without symlink support gets a one-line text file instead; agents there should open `AGENTS.md`.
- Step 4: `typecheck` passes `--noEmit` to the node config, which `build` still lets emit.
- Step 5: the first run on GitHub is the real check; the workflow has not run yet. The secret scan reads the whole history, so a test fixture that looks like a key will fail it and need a `.gitleaks.toml` allowlist.
- Step 5: the gitleaks download is pinned to its release checksum; upgrading means changing the version and the checksum together.
