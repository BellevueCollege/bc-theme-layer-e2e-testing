# bc-theme-layer-e2e-testing

Shared WordPress Playwright e2e runner for Bellevue College themes.
Specs, seeds, plugin catalogs, and snapshots stay in each theme.
This package owns the runner: wp-env, LambdaTest, auth, viewports,
shared helpers, and WordPress seed transport.

## Installation

Until the first tag exists, link the working copy. CI will consume a GitHub tag later:

```json
"bc-theme-layer-e2e-testing": "github:BellevueCollege/bc-theme-layer-e2e-testing#vX.Y.Z"
```

### Local development (`npm link`)

```bash
# In bc-theme-layer-e2e-testing
npm link

# In bellevue-2022 or bc-sitka-spruce-department-theme
npm link bc-theme-layer-e2e-testing
```

Themes keep the GitHub tag in `package.json` once a tag exists.
`npm link` only overrides `node_modules` on that machine.
After `npm install`, re-run `npm link bc-theme-layer-e2e-testing`
if the symlink disappeared.

After linking or unlinking, run `npm run env:e2e:generate` so wp-env maps the real library path.

Linked packages resolve peer imports from the library real path.
Theme Playwright scripts set `NODE_OPTIONS=--preserve-symlinks`
so those imports still resolve from the theme `node_modules`.
GitHub tag installs unpack inside the theme and do not need that flag,
but leaving it on is harmless.

## Theme contract

Each theme provides:

- `playwright.config.js` re-exporting `bc-theme-layer-e2e-testing/playwright-config`
- `tests/e2e/e2e.config.js` with product data only
- `tests/e2e/fixtures/test.js` re-exporting `bc-theme-layer-e2e-testing/fixture`
- specs, product seeds, plugin catalogs, chrome helpers, and snapshots

Shared helpers import from named package paths:

- `bc-theme-layer-e2e-testing/page`
- `bc-theme-layer-e2e-testing/editor`
- `bc-theme-layer-e2e-testing/wp-cli`
- `bc-theme-layer-e2e-testing/navigation`
- `bc-theme-layer-e2e-testing/oho-views`
- `bc-theme-layer-e2e-testing/tabcordion`
- `bc-theme-layer-e2e-testing/viewports`

Theme seed scripts may require `wordpress/php/editor-preferences.php` from the mapped library tree.

## New theme checklist

1. Link or install this package
2. Add the Playwright adapter and fixture re-export
3. Add `tests/e2e/e2e.config.js` and plugin catalogs
4. Write specs under `pages`, `layout`, and `blocks`
5. Write product seeds that require the mapped library bootstrap
6. Add theme mu-plugin shims and chrome helpers
7. Reuse the shared npm script names, calling `bc-e2e`

See [docs/runner.md](docs/runner.md) for runtime policy.
