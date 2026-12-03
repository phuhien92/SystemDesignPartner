# 0005. Use Keen's stylesheet, themed in ink, for the practice dashboard

Date: 2026-12-03 (recorded after the fact; added in b2abe87 on 2026-12-02 with the saved interviews dashboard)

## Status

Accepted

## Context

The saved interviews work (#8) added a practice dashboard, a feedback page and an interview bar. It brought in `@keen/design-system` 0.1.0, our own package (`phuhien92/keen-design-system`), which ships a token stylesheet, React components and a typed token map. Its package says hosts theme it and never modify it. The app has one design system (`.unslop-anything/design-system.md`): one ink accent, system fonts, a 6px radius, and no second palette or font. Keen's defaults are a blue accent, grays and Inter.

Keen was chosen so the dashboard's styling stays consistent with the owner's other apps, which share Keen, instead of growing a one-off set of dashboard styles in `src/styles.css`. (The reason was confirmed by the owner on 2026-12-03; the rest of this record was written from the code and the commit.)

## Decision

- **Stylesheet only.** The app imports only the stylesheet (`src/main.tsx`). It does not use Keen's React components or token map. The stylesheet defines `--keen-*` custom properties and a few scoped rules (`.keen-icon`, `[data-keen-root]` reduced-motion overrides). It loads no fonts or remote files.
- **Themed in ink.** `src/styles.css` sets every Keen semantic colour to the app's palette roles (`--ink`, `--border`, `--foreground` and so on), its body font to the system stack, and its radii to 6px, for `:root` and both `data-keen-mode` values. Keen's blue, grays and Inter never show. The dashboard's own rules read eight of those `--keen-color-semantic-*` variables.
- **Pinned tarball.** The dependency is the v0.1.0 release tarball from GitHub. `pnpm-lock.yaml` pins it with an integrity hash, so a changed file at that URL fails the install.

Deferred: using Keen's React components, publishing Keen to a registry, and whether the rest of the app moves onto Keen's tokens.

## Consequences

- Install needs github.com reachable. CI and every machine download the tarball from the release.
- Dependabot cannot see new Keen versions, because a URL dependency has no registry to check. Upgrading means changing the URL in `package.json` and running `pnpm install`.
- A Keen release that adds or renames a semantic variable can bring its default colour back into the app until `src/styles.css` maps it. Check the dashboard in both themes after each upgrade.
- The design system's "one palette, one font" rule holds only because of the mapping in `src/styles.css`. Keep that block in sync with Keen's semantic token list.
