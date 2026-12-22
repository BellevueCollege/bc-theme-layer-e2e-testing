import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const THEME_CONFIG_RELATIVE_PATH = 'tests/e2e/e2e.config.js';

/** @type {Record<string, unknown> | null} */
let cachedConfig = null;

/**
 * Theme repository root. npm scripts and Playwright run with cwd set here.
 *
 * @return {string}
 */
export function getThemeRoot() {
	return process.cwd();
}

/**
 * Installed library root, following npm link symlinks.
 *
 * @return {string}
 */
export function getLibraryRoot() {
	const requireFromLibrary = createRequire( import.meta.url );
	const packageJsonPath = requireFromLibrary.resolve(
		'bc-theme-layer-e2e-testing/package.json',
		{ paths: [ getThemeRoot() ] }
	);

	return realpathSync( path.dirname( packageJsonPath ) );
}

/**
 * Absolute path to the consuming theme's e2e config.
 *
 * @return {string}
 */
function getThemeConfigPath() {
	return path.join( getThemeRoot(), THEME_CONFIG_RELATIVE_PATH );
}

/**
 * Load product config from the consuming theme.
 *
 * Playwright loads `playwright.config.js` with `require()` in these themes, so
 * this must stay synchronous. Top-level await would make that graph unloadable.
 *
 * @return {Record<string, unknown>}
 * @throws {Error} When the theme config is missing or invalid.
 */
export function loadE2eConfig() {
	if ( cachedConfig ) {
		return cachedConfig;
	}

	const configPath = getThemeConfigPath();
	if ( ! existsSync( configPath ) ) {
		throw new Error(
			`Missing ${ THEME_CONFIG_RELATIVE_PATH }. Add theme e2e product config before running the shared runner.`
		);
	}

	const requireFromTheme = createRequire( configPath );
	const loaded = requireFromTheme( configPath );
	const config = loaded?.default ?? loaded;

	if ( ! config || typeof config !== 'object' ) {
		throw new Error( `${ THEME_CONFIG_RELATIVE_PATH } must export a default object.` );
	}

	if ( typeof config.themeSlug !== 'string' || config.themeSlug === '' ) {
		throw new Error( `${ THEME_CONFIG_RELATIVE_PATH } must set themeSlug.` );
	}

	cachedConfig = config;
	return cachedConfig;
}

/**
 * Synchronous accessor after `loadE2eConfig()` has run.
 *
 * @return {Record<string, unknown>}
 * @throws {Error} When `loadE2eConfig()` has not run.
 */
export function getLoadedE2eConfig() {
	if ( ! cachedConfig ) {
		throw new Error(
			'E2E config is not loaded. Call loadE2eConfig() before using shared helpers.'
		);
	}

	return cachedConfig;
}
