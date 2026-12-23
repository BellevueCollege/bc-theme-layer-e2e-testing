import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { normalizeE2eUrlForPlaywright } from './navigation.js';
import { settleLocatorForScreenshot } from './editor.js';
import { skipDuplicateBlockViewport } from '../policy/viewports.js';
import { getLoadedE2eConfig } from './config.js';
import { SCREENSHOT_MAX_DIFF_PIXEL_RATIO } from '../policy/screenshot.js';

export { openSharedPage } from './shared-page.js';

const VISIT_INTEGRATION_MAX_ATTEMPTS = 6;
const VISIT_INTEGRATION_BASE_RETRY_DELAY_MS = 1_000;
const FULL_PAGE_SCREENSHOT_TIMEOUT_MS = 60_000;
const FULL_PAGE_IMAGE_SETTLE_TIMEOUT_MS = 3_000;
const FULL_PAGE_LAZY_LOAD_SCROLL_STEP_PX = 800;

export const WCAG_TAGS = [
	'wcag2a',
	'wcag2aa',
	'wcag22a',
	'wcag22aa',
	'best-practice',
];

const FULL_PAGE_SCREENSHOT_OPTIONS = {
	fullPage: true,
	maxDiffPixelRatio: SCREENSHOT_MAX_DIFF_PIXEL_RATIO,
	timeout: FULL_PAGE_SCREENSHOT_TIMEOUT_MS,
};

/**
 * @param {unknown} error
 * @return {boolean}
 */
function isRetryableNavigationError( error ) {
	if ( ! ( error instanceof Error ) ) {
		return false;
	}

	return (
		error.name === 'TimeoutError' ||
		error.message.includes( 'page.goto: Timeout' ) ||
		error.message.includes( 'net::ERR_' )
	);
}

/**
 * @return {string}
 */
function getReadySelector() {
	return String( getLoadedE2eConfig().readySelector || 'main' );
}

/**
 * @return {string}
 */
function getStickyHeaderSelector() {
	return String(
		getLoadedE2eConfig().stickyHeaderSelector || getReadySelector()
	);
}

/**
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function disableScrollStateHeaderForScreenshot( page ) {
	const selector = getStickyHeaderSelector();
	await page.addStyleTag( {
		content: `
			${ selector } {
				position: relative !important;
				top: auto !important;
				left: auto !important;
				right: auto !important;
				transform: none !important;
			}
		`,
	} );
	await page.evaluate( () => window.scrollTo( 0, 0 ) );
}

/**
 * Lazy-load scroll the document, then settle all `<img>` load + decode for full-page shots.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function settlePageImagesForScreenshot( page ) {
	await page.evaluate( async ( stepPx ) => {
		const delay = ( ms ) =>
			new Promise( ( resolve ) => {
				window.setTimeout( resolve, ms );
			} );

		const maxScroll = Math.max(
			document.body.scrollHeight,
			document.documentElement.scrollHeight
		);
		for ( let y = 0; y <= maxScroll; y += stepPx ) {
			window.scrollTo( 0, y );
			await delay( 50 );
		}
	}, FULL_PAGE_LAZY_LOAD_SCROLL_STEP_PX );

	await settleLocatorForScreenshot( page.locator( 'body' ), {
		perImageTimeoutMs: FULL_PAGE_IMAGE_SETTLE_TIMEOUT_MS,
	} );

	await page.evaluate( () => window.scrollTo( 0, 0 ) );
}

/**
 * Lazy-load scroll, shared image settle/decode, and web fonts before full-page capture.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function prepareFullPageScreenshot( page ) {
	await settlePageImagesForScreenshot( page );
	await page.evaluate( () => document.fonts.ready );
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} snapshotName
 * @return {Promise<void>}
 */
export async function expectFullPageScreenshot( page, snapshotName ) {
	await prepareFullPageScreenshot( page );
	await expect( page ).toHaveScreenshot(
		snapshotName,
		FULL_PAGE_SCREENSHOT_OPTIONS
	);
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} url
 * @return {Promise<void>}
 */
export async function visitIntegrationPage( page, url ) {
	const normalized = normalizeE2eUrlForPlaywright( url );
	await gotoIntegrationPageWithRetry( page, normalized );
	await page.locator( getReadySelector() ).waitFor( { state: 'visible' } );
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} normalizedUrl
 * @return {Promise<void>}
 */
async function gotoIntegrationPageWithRetry( page, normalizedUrl ) {
	for ( let attempt = 1; attempt <= VISIT_INTEGRATION_MAX_ATTEMPTS; attempt++ ) {
		const shouldRetry = await tryGotoIntegrationPage(
			page,
			normalizedUrl,
			attempt
		);
		if ( ! shouldRetry ) {
			return;
		}

		await delay( VISIT_INTEGRATION_BASE_RETRY_DELAY_MS * attempt );
	}
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} normalizedUrl
 * @param {number} attempt
 * @return {Promise<boolean>} True when the caller should retry.
 */
async function tryGotoIntegrationPage( page, normalizedUrl, attempt ) {
	let response;
	try {
		response = await page.goto( normalizedUrl, {
			waitUntil: 'domcontentloaded',
		} );
	} catch ( gotoError ) {
		return shouldRetryNavigationError( gotoError, attempt );
	}

	const status = response?.status() ?? 0;
	if ( status > 0 && status < 500 ) {
		return false;
	}

	if ( attempt === VISIT_INTEGRATION_MAX_ATTEMPTS ) {
		throw new Error(
			`visitIntegrationPage failed after ${ VISIT_INTEGRATION_MAX_ATTEMPTS } ` +
				`attempts (HTTP ${ status }): ${ normalizedUrl }`
		);
	}

	return true;
}

/**
 * @param {unknown} gotoError
 * @param {number} attempt
 * @return {boolean}
 */
function shouldRetryNavigationError( gotoError, attempt ) {
	if (
		isRetryableNavigationError( gotoError ) &&
		attempt < VISIT_INTEGRATION_MAX_ATTEMPTS
	) {
		return true;
	}

	throw gotoError;
}

/**
 * Click a tabcordion tab or accordion control after scrolling it clear of the
 * sticky header.
 *
 * @param {import('@playwright/test').Locator} locator
 * @return {Promise<void>}
 */
export async function clickTabcordionControl( locator ) {
	await locator.evaluate( ( element ) => {
		element.scrollIntoView( { block: 'center', inline: 'nearest' } );
	} );
	await locator.click();
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 * @return {Promise<import('axe-core').AxeResults>}
 */
export async function runAxeOnSelector( page, selector ) {
	return new AxeBuilder( { page } )
		.include( selector )
		.withTags( WCAG_TAGS )
		.analyze();
}

/**
 * Desktop ARIA tree baseline for integration pages.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} snapshotFileName YAML file under the spec's `__snapshots__` directory.
 * @param {string} [contentSelector='main']
 * @return {Promise<void>}
 */
export async function expectIntegrationAriaSnapshot(
	page,
	testInfo,
	snapshotFileName,
	contentSelector = 'main'
) {
	skipDuplicateBlockViewport( testInfo );
	await expect( page.locator( contentSelector ) ).toMatchAriaSnapshot( {
		name: snapshotFileName,
	} );
}

/**
 * Disable sticky site header for tall element screenshots.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
export async function prepareAdjacencyScreenshot( page ) {
	await disableScrollStateHeaderForScreenshot( page );
}
