import { execSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
	formatWpCliShellArgument,
	E2E_LIBRARY_CONTAINER_PATH,
	getHostE2eBaseUrl,
	getMainSiteBaseUrl,
	getThemeContainerPath,
	resolveWpEnvNodeEntryPath,
	WP_ENV_E2E_CONFIG,
} from './env.js';
import { getLoadedE2eConfig, getThemeRoot } from './config.js';

const projectRoot = getThemeRoot();
const wpEnvNodeEntry = resolveWpEnvNodeEntryPath( projectRoot );
const DEFAULT_CLI_SITE_URL = getHostE2eBaseUrl();
const ANNOUNCEMENT_BANNER_TEST_IMAGE_ALT = 'E2E announcement banner test image';
const WP_ENV_BOOT_RETRY_LIMIT = 30;
const WP_ENV_BOOT_RETRY_DELAY_MS = 2_000;

export const THEME_SLUG = String( getLoadedE2eConfig().themeSlug );
export const THEME_PATH = getThemeContainerPath();

/**
 * Block until wp-env may have finished booting (cross-platform).
 */
function waitForWpEnvBootRetry() {
	const seconds = Math.max( 1, Math.ceil( WP_ENV_BOOT_RETRY_DELAY_MS / 1000 ) );

	if ( process.platform === 'win32' ) {
		spawnSync( 'ping', [ '127.0.0.1', '-n', String( seconds + 1 ) ], {
			stdio: 'ignore',
		} );
		return;
	}

	spawnSync( 'sleep', [ String( seconds ) ], { stdio: 'ignore' } );
}

/**
 * @param {import('child_process').SpawnSyncReturns<string>} result
 * @return {boolean}
 */
function isWpEnvNotInitialized( result ) {
	const combined = `${ result.stdout || '' }\n${ result.stderr || '' }`;
	return combined.includes( 'Environment not initialized' );
}

/**
 * Run a WP-CLI command in the e2e wp-env environment.
 *
 * @param {string} command WP-CLI command without the leading `wp`.
 * @param {{ url?: string }} [options]
 * @return {string}
 * @throws {Error} When WP-CLI fails after boot retries.
 */
export function runE2eCli( command, options = {} ) {
	const siteUrl = options.url ?? DEFAULT_CLI_SITE_URL;
	const wpCommand = command.includes( '--url=' )
		? command
		: `${ command } --url=${ siteUrl }`;
	const shellCommand =
		`"${ process.execPath }" "${ wpEnvNodeEntry }" ` +
		`run --config=${ WP_ENV_E2E_CONFIG } cli ${ wpCommand }`;

	for ( let attempt = 1; attempt <= WP_ENV_BOOT_RETRY_LIMIT; attempt++ ) {
		const result = tryRunWpCliShellCommand( shellCommand, wpCommand, attempt );
		if ( result !== null ) {
			return result;
		}
	}

	throw new Error( `WP-CLI failed after ${ WP_ENV_BOOT_RETRY_LIMIT } attempts.` );
}

/**
 * @param {string} shellCommand
 * @param {string} wpCommand
 * @param {number} attempt
 * @return {string | null} Command output, or null when the caller should retry.
 */
function tryRunWpCliShellCommand( shellCommand, wpCommand, attempt ) {
	try {
		return execSync( shellCommand, {
			cwd: projectRoot,
			encoding: 'utf8',
			env: process.env,
			stdio: [ 'pipe', 'pipe', 'pipe' ],
		} ).trim();
	} catch ( error ) {
		if (
			isWpEnvNotInitialized( error ) &&
			attempt < WP_ENV_BOOT_RETRY_LIMIT
		) {
			waitForWpEnvBootRetry();
			return null;
		}

		throwWpCliFailure( wpCommand, error );
	}
}

/**
 * @param {string} wpCommand
 * @param {unknown} error
 * @return {never}
 */
function throwWpCliFailure( wpCommand, error ) {
	const result = error;
	const stderr = result?.stderr?.toString() ?? '';
	const stdout = result?.stdout?.toString() ?? '';
	throw new Error( `WP-CLI failed: ${ wpCommand }\n${ stderr }\n${ stdout }` );
}

/**
 * @param {number} attachmentId
 */
function setAnnouncementBannerTestImageAlt( attachmentId ) {
	runE2eCli(
		`wp post meta update ${ attachmentId } _wp_attachment_image_alt ${ formatWpCliShellArgument(
			ANNOUNCEMENT_BANNER_TEST_IMAGE_ALT
		) }`
	);
}

/**
 * @return {number}
 */
function importTestImageAttachment() {
	const libraryImagePath = `${ E2E_LIBRARY_CONTAINER_PATH }/php/assets/test-image-260x174.png`;
	const relativeImagePath = getLoadedE2eConfig().testImageRelativePath;
	const importPath =
		typeof relativeImagePath === 'string' && relativeImagePath !== ''
			? `${ THEME_PATH }/${ relativeImagePath }`
			: libraryImagePath;
	const result = runE2eCli( `wp media import ${ importPath } --porcelain` );
	const attachmentId = parseInt( result, 10 );
	setAnnouncementBannerTestImageAlt( attachmentId );
	return attachmentId;
}

let cachedTestImageAttachmentId = null;

/**
 * Upload the standard announcement-banner test image and return its attachment ID.
 *
 * @return {number}
 */
export function uploadTestImage() {
	if ( cachedTestImageAttachmentId !== null ) {
		setAnnouncementBannerTestImageAlt( cachedTestImageAttachmentId );
		return cachedTestImageAttachmentId;
	}

	cachedTestImageAttachmentId = importTestImageAttachment();
	return cachedTestImageAttachmentId;
}

const blockFrontendSeedRequestPath = path.join(
	projectRoot,
	'tests/fixtures/.e2e-block-seed-request.json'
);

/** @type {Record<string, Record<string, { pageUrl: string }>>} */
const cachedBlockFrontendPagesByBlock = {};

/**
 * Publish one page per block variant for frontend-only e2e tests.
 *
 * @param {string} blockName Full block name.
 * @param {Record<string, { attributes: Record<string, unknown> }>} variants
 * @return {Record<string, { pageUrl: string }>}
 */
export function seedBlockFrontendPages( blockName, variants ) {
	if ( cachedBlockFrontendPagesByBlock[ blockName ] ) {
		return cachedBlockFrontendPagesByBlock[ blockName ];
	}

	writeFileSync(
		blockFrontendSeedRequestPath,
		JSON.stringify( { blockName, variants } ),
		'utf8'
	);

	const seedFile =
		getLoadedE2eConfig().blockFrontendSeedFile ||
		'tests/fixtures/seed-e2e-block-frontend-pages.php';
	const result = runE2eCli( `wp eval-file ${ THEME_PATH }/${ seedFile }` );
	const parsed = JSON.parse( result );
	cachedBlockFrontendPagesByBlock[ blockName ] = parsed;
	return parsed;
}

let cachedCoreSiteSeed = null;
let cachedIntegrationSeed = null;

/**
 * @param {string} seedFile
 * @param {string} [siteUrl]
 * @return {Record<string, unknown>}
 */
function evalThemeSeedFile( seedFile, siteUrl ) {
	const result = runE2eCli(
		`wp eval-file ${ THEME_PATH }/${ seedFile }`,
		siteUrl ? { url: siteUrl } : {}
	);
	return JSON.parse( result );
}

/**
 * @return {string|undefined}
 */
function getCoreSiteSeedUrl() {
	if ( getLoadedE2eConfig().coreSiteSeedSite === 'main' ) {
		return getMainSiteBaseUrl();
	}

	return undefined;
}

/**
 * @return {Record<string, unknown>|null}
 */
function tryLoadCoreSiteSeedFromDatabase() {
	const readFile = getLoadedE2eConfig().coreSiteSeedReadFile;
	if ( typeof readFile !== 'string' || readFile === '' ) {
		return null;
	}

	try {
		const existing = evalThemeSeedFile( readFile, getCoreSiteSeedUrl() );
		const readyKey = getLoadedE2eConfig().coreSiteReadyKey || 'coreProgramId';
		if ( existing?.[ readyKey ] ) {
			return existing;
		}
	} catch {
		// Missing or corrupt option — caller may run PHP seed.
	}

	return null;
}

/**
 * Seed main-site core content when the theme config names a core seed file.
 *
 * @return {Record<string, unknown>|null}
 */
export function seedCoreSiteData() {
	const seedFile = getLoadedE2eConfig().coreSiteSeedFile;
	if ( typeof seedFile !== 'string' || seedFile === '' ) {
		return null;
	}

	if ( cachedCoreSiteSeed ) {
		return cachedCoreSiteSeed;
	}

	const fromDatabase = tryLoadCoreSiteSeedFromDatabase();
	if ( fromDatabase ) {
		cachedCoreSiteSeed = fromDatabase;
		return cachedCoreSiteSeed;
	}

	cachedCoreSiteSeed = evalThemeSeedFile( seedFile, getCoreSiteSeedUrl() );
	return cachedCoreSiteSeed;
}

/**
 * @return {Record<string, unknown>}
 */
function readIntegrationSeedMapFromDatabase() {
	const readFile =
		getLoadedE2eConfig().integrationSeedReadFile ||
		'tests/fixtures/e2e-read-integration-seed.php';
	const result = runE2eCli( `wp eval-file ${ THEME_PATH }/${ readFile }` );
	return JSON.parse( result );
}

/**
 * @return {Record<string, unknown>}
 */
function runIntegrationSeedPhp() {
	const seedFile =
		getLoadedE2eConfig().integrationSeedFile ||
		'tests/fixtures/seed-e2e-integration.php';
	const result = runE2eCli( `wp eval-file ${ THEME_PATH }/${ seedFile }` );
	return JSON.parse( result );
}

/**
 * @return {Record<string, unknown>|null}
 */
function tryLoadIntegrationSeedFromDatabase() {
	try {
		const existing = readIntegrationSeedMapFromDatabase();
		const readyKey = getLoadedE2eConfig().integrationReadyKey || 'homeUrl';
		if ( existing?.[ readyKey ] ) {
			return existing;
		}
	} catch {
		// Missing or corrupt option — caller may run PHP seed.
	}

	return null;
}

/**
 * Return the integration URL map for Playwright.
 *
 * @return {Record<string, unknown>}
 */
export function seedIntegrationData() {
	if ( cachedIntegrationSeed ) {
		return cachedIntegrationSeed;
	}

	seedCoreSiteData();

	const fromDatabase = tryLoadIntegrationSeedFromDatabase();
	if ( fromDatabase ) {
		cachedIntegrationSeed = fromDatabase;
		return cachedIntegrationSeed;
	}

	cachedIntegrationSeed = runIntegrationSeedPhp();
	return cachedIntegrationSeed;
}

let cachedSiteChromeSeed = null;

/**
 * Reseed menus and site options (idempotent).
 *
 * @return {Record<string, unknown>}
 */
export function seedSiteChromeData() {
	if ( cachedSiteChromeSeed ) {
		return cachedSiteChromeSeed;
	}

	if ( getLoadedE2eConfig().chromeSeedRequiresIntegration !== false ) {
		seedIntegrationData();
	}
	const chromeFile =
		getLoadedE2eConfig().chromeSeedFile ||
		'tests/fixtures/seed-site-chrome.php';
	const result = runE2eCli( `wp eval-file ${ THEME_PATH }/${ chromeFile }` );
	cachedSiteChromeSeed = JSON.parse( result );
	return cachedSiteChromeSeed;
}

/**
 * Warm in-process seed caches from the database when wp-env is already running.
 *
 * @return {void}
 */
export function warmE2eSeedCachesFromDatabase() {
	if ( ! cachedCoreSiteSeed ) {
		const coreMap = tryLoadCoreSiteSeedFromDatabase();
		if ( coreMap ) {
			cachedCoreSiteSeed = coreMap;
		}
	}

	if ( ! cachedIntegrationSeed ) {
		const fromDatabase = tryLoadIntegrationSeedFromDatabase();
		if ( fromDatabase ) {
			cachedIntegrationSeed = fromDatabase;
		}
	}
}
