# Plan: repo setup, borrowed from plannotator

Date: 2026-12-03. Status: proposed, nothing below is built yet except step 0.

Source: a read of https://github.com/backnotprop/plannotator (its `adr/`, `.github/`, `AGENTS.md`, `tests/`). We take the parts that fit a one-person Electron app and leave the rest.

## Step 0: decision records (done in this change)

`docs/adr/` with an index, a template, four records and `tests/adr/adr.test.ts`. Plannotator has ADRs but no index, no template, duplicate numbers and no rule for when to write one; we fix all four.

## Steps, in order

1. **Pick one package manager.** The repo has `package-lock.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml`. Keep npm (every script and doc uses it), delete the pnpm files. Must happen before CI, or CI installs a different tree than you do.
2. **One instruction file.** `AGENTS.md` and `CLAUDE.md` overlap and both drift: they say Electron 31, `package.json` has 32, and `CLAUDE.md` still lists `src/recorder/` and `src/chatbot/`, which moved under `src/features/`. Make `AGENTS.md` the source, `CLAUDE.md` a symlink to it (as plannotator does), and fix the stale facts.
3. **Instruction-file guard test.** Like plannotator's `tests/agents-md-size.test.ts`: a size budget, every linked path exists, and the Electron major matches `package.json`. Catches step 2's drift next time.
4. **`npm run typecheck`.** `tsc --noEmit` for both tsconfigs, split out of `build` so CI and agents can run it alone.
5. **CI: `.github/workflows/ci.yml`.** On pull request and push to main: `npm ci`, `npm run typecheck`, `npm test` under `xvfb-run` (the icon tests start Electron). Plus a gitleaks step, because the app handles API keys and OAuth tokens. Plannotator runs 17 workflows; we need one.
6. **PR template.** `.github/pull_request_template.md` with Summary, Verified, Ran without error, Needs a human, Not run, and a "Decision record" line.
7. **Dependabot.** Weekly, minor and patch grouped, a 7-day cooldown, for npm and GitHub Actions. Electron security releases matter.

## Later, only if the repo goes public

`SECURITY.md` (private advisory reporting), a short `CONTRIBUTING.md`, a bug report issue form, and tag-driven releases with a version check.

## Not taking

Dual MIT/Apache licence, semgrep/trivy/zizmor scanning, Renovate on top of Dependabot, Quint formal models, CODEOWNERS. Each is cost without a matching risk at our size.

## Open questions for you

- Is the repo going public? That decides the "later" list.
- OK to delete the pnpm files (step 1)?
