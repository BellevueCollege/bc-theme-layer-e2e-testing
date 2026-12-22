# Shared e2e runner

## Runtimes

- `cli/`: host process orchestration. Invoke with `bc-e2e` from the theme root.
- `playwright/`: host Playwright config, fixtures, and helpers.
- `wordpress/`: the only tree mounted into wp-env, at `wp-content/bc-e2e-library`.

## Named exports

Themes import from these package paths:

| Path | Used for |
|------|----------|
| `bc-theme-layer-e2e-testing/playwright-config` | Theme `playwright.config.js` |
| `bc-theme-layer-e2e-testing/global-setup` | Resolved by the shared Playwright config |
| `bc-theme-layer-e2e-testing/fixture` | Theme fixture re-export |
| `bc-theme-layer-e2e-testing/page` | Integration navigation, screenshots, axe, ARIA snapshots |
| `bc-theme-layer-e2e-testing/editor` | Editor setup, ACF preview waits, locator screenshot settle |
| `bc-theme-layer-e2e-testing/wp-cli` | Seed helpers, `runE2eCli`, `THEME_PATH`, `THEME_SLUG` |
| `bc-theme-layer-e2e-testing/navigation` | LambdaTest URL remap for seeded permalinks |
| `bc-theme-layer-e2e-testing/oho-views` | Listing filter and search helpers |
| `bc-theme-layer-e2e-testing/tabcordion` | Tab and accordion activation |
| `bc-theme-layer-e2e-testing/viewports` | Viewport projects and skip helpers |

Internal screenshot settle, LambdaTest tunnel, and auth helpers stay inside the package.

## Local link

Use `npm link` during development.
Generate resolves the real library path before writing `.wp-env.e2e.json`.
Local Playwright runs use `--preserve-symlinks` so peer packages resolve from the theme.

## Policy

- Desktop `1440×900`, tablet `768×1024`, mobile `375×812`
- Host URL is `127.0.0.1`, never the wp-scripts `localhost` default
- Tags: `@viewport`, `@visual`, `@aria`, `@desktop-only`, `@narrow-only`
- Visual auth remaps REST storage state for LambdaTest
- Default page `@aria` landmark is `main`. Document any theme override, such as Sitka page snapshots on `body` and Sitka Flexible Page `.narrow-content`.
