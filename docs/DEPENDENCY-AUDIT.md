# Dependency security audit — 25 December 2026

Development branch only. Nothing here has been deployed.

## Website and API (root lockfile)

Before: 8 warnings (6 high, 2 moderate). After: 5 high, 0 moderate.

| Package | Advisory | What was done |
|---|---|---|
| semver 7.8.5 (moderate) | npm advisory 1253088 (affects 7.0.0–7.8.5) | Updated to 7.8.6 (patch). Used at runtime by jsonwebtoken. |
| postcss 8.4.31 inside Next (high, 4 advisories) | XSS in stringify output; source-map file reads | `overrides.next.postcss = ^8.5.28`. Next now shares the postcss 8.5.28 already used by Tailwind. Not upgrading Next (the audit's own fix is Next 16, a major). |
| next (moderate) | Only through the postcss above | Cleared by the postcss override. |
| zod 3.25.76 (high) | GHSA-mrhx-c7xc-m3w5: memory use when validating oversized constrained collections | **Not changed.** The only fix is zod 4, a major rewrite used by every API route. Mitigated today: request bodies are capped at 1 MB (`express.json({ limit: '1mb' })`). **Owner decision:** schedule the zod 4 migration as its own task after launch, or accept. |
| prisma / @prisma/config 6.19.3 (high) | Only through effect and deepmerge-ts below | **Not changed.** |
| effect 3.21.0 (high) | GHSA-7589-6fvf-x4pw: slow regular expression in `Schema.TemplateLiteral` | **Not changed.** Prisma's command-line tool pins it. It reads only the project's own config file at build and migrate time, never member input. |
| deepmerge-ts 7.1.5 (high) | GHSA-ggr8-5vv4-36mx: deep recursion on self-referencing objects | **Not changed.** Same as effect: Prisma command-line tool only, local config. |

npm 10.9.9 would not apply overrides for effect and deepmerge-ts. It left both packages out, which broke the Prisma command-line tool, so those overrides were removed rather than hand-editing the lockfile. The proper fix is Prisma 7, a major upgrade with a new config file. **Owner decision:** plan it after launch, or accept.

`npm ci --dry-run` succeeds with the new lockfile.

## Native app (apps/native lockfile)

Before: 30 warnings (22 moderate, 8 high). After: 28 (22 moderate, 6 high).

- Applied the non-breaking `npm audit fix`: ws, engine.io-client and babel-plugin-istanbul (patch and minor versions).
- What is left (css-what, domutils, glob, minimatch, parse5) comes through Expo's and Jest's build and test tools. npm's only offered fix needs `--force` (downgrades or majors), so these were left alone. None of them ships inside the app.

## Checks run after the change

- API full suite on PostgreSQL: 2026/2026 passed.
- API full suite on SQLite: 2025/2026. The one failure was `tests/repair5-limits.test.ts` ("a gathering with 2 places…"), with SQLite socket and transaction timeouts under simultaneous writes. It is a timing flake, not a wrong result: the same file then passed 6/6 three times alone, and passed in both full runs earlier the same day. None of the changed packages touch the database.
- Website: `next build` compiled successfully; website unit tests 10/10.
- Shared package tests 83/83.
- Native: type check clean; jest 72 suites, 809/809.
