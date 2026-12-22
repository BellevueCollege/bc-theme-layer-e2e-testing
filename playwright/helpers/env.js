import path from 'node:path';
import { getLoadedE2eConfig, loadE2eConfig } from './config.js';

/** WordPress wp-env e2e port (must match `.wp-env.e2e.json` and the e2e mu-plugin). */
export const E2E_WP_PORT = 8889;

/**
 * PHP version for the wp-env WordPress container (`phpVersion` in `.wp-env.e2e.json`).
 * Change this constant, then regenerate wp-env and recreate the environment if the image changed.
 *
 * Not the same as Azure hosted-agent PHP for `composer install`.
 */
export const E2E_WP_ENV_PHP_VERSION = '8.5';

export const WP_ENV_E2E_CONFIG = '.wp-env.e2e.json';

/** Generated WP-CLI steps for host after-start seeding. */
export const WP_ENV_E2E_AFTER_START_PLAN = '.wp-env.e2e.after-start.json';

/** Playwright webServer waits for this line in the start command stdout. */
export const WP_ENV_E2E_READY_LOG = '[e2e] wp-env e2e ready';

/** MariaDB image pulled by @wordpress/env Docker compose. */
export const WP_ENV_MARIADB_IMAGE = 'mariadb:lts';

/** Container path where the library WordPress tree is mounted. */
export const E2E_LIBRARY_CONTAINER_PATH = '/var/www/html/wp-content/bc-e2e-library';

loadE2eConfig();

/**
 * @return {string}
 */
function getConfiguredSitePath() {
	const sitePath = getLoadedE2eConfig().sitePath;
	if ( typeof sitePath !== 'string' ) {
		return '';
	}

	return sitePath.replace( /^\/+|\/+$/g, '' );
}

/**
 * wp-scripts defaults WP_BASE_URL to localhost. Host tests must use 127.0.0.1
 * so WordPress cookies, REST, and asset URLs stay on one origin.
 *
 * @param {string} hostname
 * @return {boolean}
 */
function isLoopbackHostname( hostname ) {
	return (
		hostname === 'localhost' ||
		hostname === '127.0.0.1' ||
		hostname === '::1' ||
		hostname === '[::1]'
	);
}

/**
 * @return {URL | null}
 */
function parseWpBaseUrl() {
	if ( ! process.env.WP_BASE_URL ) {
		return null;
	}

	try {
		return new URL( process.env.WP_BASE_URL );
	} catch {
		return null;
	}
}

/**
 * Network main site base URL (no path).
 *
 * @return {string}
 */
export function getMainSiteBaseUrl() {
	const parsed = parseWpBaseUrl();
	if ( parsed ) {
		const hostname = isLoopbackHostname( parsed.hostname )
			? '127.0.0.1'
			: parsed.hostname;
		const port = parsed.port || String( E2E_WP_PORT );
		return `${ parsed.protocol }//${ hostname }:${ port }`;
	}

	return `http://127.0.0.1:${ E2E_WP_PORT }`;
}

/**
 * Base URL for host-side Playwright runs and WP-CLI seeding.
 *
 * @return {string}
 */
export function getHostE2eBaseUrl() {
	const parsed = parseWpBaseUrl();
	if ( parsed && ! isLoopbackHostname( parsed.hostname ) ) {
		return process.env.WP_BASE_URL.replace( /\/$/, '' );
	}

	const sitePath = getConfiguredSitePath();
	if ( sitePath === '' ) {
		return getMainSiteBaseUrl();
	}

	return `${ getMainSiteBaseUrl() }/${ sitePath }`;
}

/**
 * Playwright baseURL must end with `/` so relative paths resolve correctly.
 *
 * @return {string}
 */
export function getPlaywrightBaseUrl() {
	return `${ getHostE2eBaseUrl() }/`;
}

/**
 * Port parsed from WP_BASE_URL when set.
 *
 * @return {number}
 */
export function getE2ePort() {
	if ( process.env.WP_BASE_URL ) {
		try {
			const port = new URL( process.env.WP_BASE_URL ).port;
			if ( port ) {
				return Number.parseInt( port, 10 );
			}
		} catch {
			// keep default port
		}
	}

	return E2E_WP_PORT;
}

/**
 * Whether the current process is running in a CI pipeline.
 *
 * Azure Pipelines sets TF_BUILD but not CI; GitHub Actions sets CI=true.
 *
 * @return {boolean}
 */
export function isCiEnvironment() {
	if ( process.env.CI === 'false' || process.env.CI === '0' ) {
		return false;
	}

	return Boolean( process.env.CI ) || process.env.TF_BUILD === 'True';
}

/**
 * When true, e2e plugin resolution ignores local path overrides.
 *
 * @return {boolean}
 */
export function isStrictE2ePluginResolution() {
	return isCiEnvironment() || process.env.E2E_STRICT_PLUGINS === '1';
}

/**
 * Absolute path to the wp-env CLI entry script (Node, not the `.bin` shim).
 *
 * @param {string} projectRoot Repository root containing `node_modules`.
 * @return {string}
 */
export function resolveWpEnvNodeEntryPath( projectRoot ) {
	return path.join(
		projectRoot,
		'node_modules',
		'@wordpress',
		'env',
		'bin',
		'wp-env'
	);
}

/**
 * Quote a WP-CLI argument for the host shell (`cmd.exe` on Windows, POSIX sh elsewhere).
 *
 * @param {string} value
 * @return {string}
 */
export function formatWpCliShellArgument( value ) {
	const stringValue = String( value );

	if ( process.platform === 'win32' ) {
		return `"${ stringValue.replace( /"/g, '""' ) }"`;
	}

	return `'${ stringValue.replace( /'/g, "'\\''" ) }'`;
}

/**
 * Quote the theme permalink structure for `wp rewrite structure`.
 *
 * @return {string}
 */
export function formatRewriteStructureForHostShell() {
	const structure = String(
		getLoadedE2eConfig().permalinkStructure || '/%postname%/'
	);

	if ( process.platform === 'win32' ) {
		return structure;
	}

	return `'${ structure }'`;
}

/**
 * Container path of the mapped theme under test.
 *
 * @return {string}
 */
export function getThemeContainerPath() {
	return `/var/www/html/wp-content/themes/${ getLoadedE2eConfig().themeSlug }`;
}
