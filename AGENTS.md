# Agent guide: `bc-theme-layer-e2e-testing`

Shared WordPress Playwright e2e runner for Bellevue College themes.
This repo is the runner, not a test suite.
Specs, product seeds, plugin catalogs, and snapshots stay in each theme.

Human install and theme-contract notes: [`README.md`](README.md).
Runtime policy: [`docs/runner.md`](docs/runner.md).
Theme agents keep using each theme’s `tests/AGENTS.md`.

## Stack

- Package `bc-theme-layer-e2e-testing` `0.1.0`, ESM, Node `^22.22.2 || ^24.15.0 || >=26.0.0`
- Peers: `@playwright/test` `1.64.1`, `@wordpress/scripts` `37.3.0`,
  `@wordpress/env` `12.1.0`, `@wordpress/e2e-test-utils-playwright` `3.4.0`,
  `@axe-core/playwright` `4.14.0`
- Host URL `http://127.0.0.1:8889`. Sitka uses `/e2e-dept` on that host.

## Commands

This package has no Playwright suite. Run proof from a consuming theme root after `npm link`.

```bash
# In this repo
npm link

# In bellevue-2022 or bc-sitka-spruce-department-theme
npm link bc-theme-layer-e2e-testing
npm run env:e2e:generate
npm run env:e2e:start
npm run test:e2e:verify-viewport-tags
npm run test:e2e:functional -- tests/e2e/pages/Homepage.spec.js
```

`bc-e2e` subcommands, run from the theme root:

```text
bc-e2e env-generate
bc-e2e env-start
bc-e2e env-reseed
bc-e2e env-verify
bc-e2e tunnel-ensure|tunnel-start|tunnel-detached|tunnel-wait|tunnel-stop
bc-e2e print-chrome-version
bc-e2e rank-junit <junit.xml>
bc-e2e verify-viewport-tags
bc-e2e verify-junit-skips
```

Theme npm scripts wrap those commands. After `env:e2e:start`, functional runs use `E2E_WPENV_RUNNING=1`.

## Structure

- `cli/`: host orchestration. `bc-e2e` dispatches these scripts.
- `playwright/`: config factory, fixtures, helpers, LambdaTest, viewport policy.
- `wordpress/`: the only tree mounted into wp-env, at `wp-content/bc-e2e-library`.
- Theme contract: `tests/e2e/e2e.config.js` plus named imports such as `bc-theme-layer-e2e-testing/page`.

Named exports: `playwright-config`, `global-setup`, `fixture`, `page`,
`editor`, `wp-cli`, `navigation`, `oho-views`, `tabcordion`, `viewports`.

## Runtime policy

- Port `8889`. Host URL uses `127.0.0.1`, never the wp-scripts `localhost` default.
- Generate must `realpath` a linked install before writing `.wp-env.e2e.json`.
- Linked Playwright runs need `NODE_OPTIONS=--preserve-symlinks`.
- Locked viewports: desktop `1440×900`, tablet `768×1024`, mobile `375×812`.
- Locked tags: `@viewport`, `@visual`, `@aria`, `@desktop-only`, `@narrow-only`.
- LambdaTest visual runs remap REST storage state and proxy loopback URLs through the tunnel.

## Code style

- ESM with `node:` imports.
- JSDoc on public APIs. PHP helpers stay typed.
- No barrel `index.js`.
- Keep host JS, Playwright, and container PHP in their trees.

## Proof

From the theme that currently owns port `8889`:

```bash
npm run env:e2e:generate
npm run test:e2e:verify-viewport-tags
npm run test:e2e:functional -- tests/e2e/pages/Homepage.spec.js
npm run test:e2e:functional -- tests/e2e/blocks/AnnouncementBanner.spec.js
```

Sitka has no `Homepage.spec.js`. If Sitka owns `8889`, run generate,
viewport tags, one Sitka page spec, and
`tests/e2e/blocks/AnnouncementBanner.spec.js`.

When a theme run fails, inspect that theme’s `artifacts/test-results/` before changing the runner.

## Git

Do not commit unless asked. Do not add `file:` or local-path theme dependencies. Do not tag or push unless asked.

## Boundaries

Always:

- Keep host JS, Playwright, and container PHP in `cli/`, `playwright/`, and `wordpress/`.
- Update this file when commands, exports, or runtime policy change.

Ask first:

- Changing locked policy such as viewports, tags, port, or public exports.

Never:

- Add theme specs, snapshots, or product seeds to this repo.
- Map `node_modules` into WordPress.
- Commit secrets, LambdaTest credentials, or generated `.wp-env.e2e.json`.
- Start a second wp-env stack on port `8889`.
