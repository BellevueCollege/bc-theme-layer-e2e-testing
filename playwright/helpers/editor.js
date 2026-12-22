import path from 'node:path';
import { getLibraryRoot, getLoadedE2eConfig, getThemeRoot } from './config.js';

const libraryRoot = getLibraryRoot();
const SCREENSHOT_STABILITY_CSS_PATHS = [
	path.join( libraryRoot, 'playwright/css/screenshot-stability.css' ),
];
if (
	typeof getLoadedE2eConfig().extraScreenshotCss === 'string' &&
	getLoadedE2eConfig().extraScreenshotCss !== ''
) {
	SCREENSHOT_STABILITY_CSS_PATHS.push(
		path.join( getThemeRoot(), String( getLoadedE2eConfig().extraScreenshotCss ) )
	);
}

/** @type {WeakSet<import('@playwright/test').Page>} */
const pagesWithScreenshotStabilityStyles = new WeakSet();

/** @type {WeakSet<import('@playwright/test').Frame>} */
const framesWithScreenshotStabilityStyles = new WeakSet();

/**
 * Exit the code editor and return to the visual block editor if active.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function exitCodeEditor( page ) {
	const exitButton = page.getByRole( 'button', { name: 'Exit code editor' } );
	if ( await exitButton.isVisible() ) {
		await exitButton.click();
	}
}

/**
 * Open a published frontend page.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} url
 * @return {Promise<void>}
 */
export async function visitPublishedFrontend( page, url ) {
	await page.goto( url, { waitUntil: 'domcontentloaded' } );
}

/**
 * Dismiss the "Choose a pattern" starter modal if it appears.
 *
 * Preferences should prevent it; this is a defensive fallback when multisite
 * preference meta was not seeded for the current blog.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<boolean>} Whether a modal was dismissed.
 */
async function dismissStarterPatternModal( page ) {
	const dialog = page.getByRole( 'dialog', { name: /choose a pattern/i } );
	if ( ! ( await dialog.isVisible().catch( () => false ) ) ) {
		return false;
	}

	const closeButton = dialog.getByRole( 'button', { name: /close/i } );
	if ( await closeButton.isVisible().catch( () => false ) ) {
		await closeButton.click();
	} else {
		await page.keyboard.press( 'Escape' );
	}

	await dialog.waitFor( { state: 'hidden', timeout: 5_000 } ).catch( () => {} );
	return true;
}

/**
 * The editor is ready when its canvas is visible.
 * `load` waits for every admin script, and LambdaTest serves those over one HTTP/1.1 tunnel.
 */
const EDITOR_OPEN_TIMEOUT_MS = 120_000;

/**
 * Prepare a new page in the block editor.
 *
 * @param {Object} actors
 * @param {import('@playwright/test').Page} actors.page
 * @param {import('@wordpress/e2e-test-utils-playwright').Editor} actors.editor
 * @return {Promise<void>}
 */
export async function prepareEditorPage( { editor, page } ) {
	await page.goto( 'wp-admin/post-new.php?post_type=page', {
		waitUntil: 'domcontentloaded',
		timeout: EDITOR_OPEN_TIMEOUT_MS,
	} );

	if ( page.url().includes( 'wp-login.php' ) ) {
		throw new Error(
			`Not logged in (redirected to ${ page.url() } ). ` +
				'LambdaTest editor tests need admin cookies remapped in global setup; ' +
				're-run after `npm run env:e2e:start`.'
		);
	}

	await page.waitForFunction( () => window?.wp?.data, null, {
		timeout: EDITOR_OPEN_TIMEOUT_MS,
	} );
	await editor.setPreferences( 'core/edit-post', {
		welcomeGuide: false,
		fullscreenMode: false,
	} );
	await exitCodeEditor( page );
	await dismissStarterPatternModal( page );
	await editor.canvas.locator( 'body' ).waitFor( {
		state: 'visible',
		timeout: EDITOR_OPEN_TIMEOUT_MS,
	} );
}

/**
 * Wait until an ACF block preview is mounted in the editor canvas.
 *
 * @param {import('@wordpress/e2e-test-utils-playwright').Editor} editor
 * @param {string} blockName
 * @return {Promise<import('@playwright/test').Locator>}
 */
export async function waitForAcfBlockInEditor( editor, blockName ) {
	const block = editor.canvas.locator( `[data-type="${ blockName }"]` );
	await block.waitFor( { state: 'visible', timeout: 15_000 } );

	return block;
}

/**
 * Insert a child block into the currently selected Mayflower parent in the editor.
 *
 * @param {import('@wordpress/e2e-test-utils-playwright').Editor} editor
 * @param {string} blockName
 * @return {Promise<void>}
 */
export async function insertMayflowerChildBlock( editor, blockName ) {
	await editor.insertBlock( { name: blockName } );
}

/**
 * @param {import('@wordpress/e2e-test-utils-playwright').Editor} editor
 * @param {string} blockName
 * @param {string} [headingText] When set, wait for preview heading text before screenshots.
 * @return {Promise<import('@playwright/test').Locator>}
 */
export async function waitForAcfBlockEditorPreview(
	editor,
	blockName,
	headingText = ''
) {
	const block = await waitForAcfBlockInEditor( editor, blockName );

	if ( headingText ) {
		await block
			.getByText( headingText, { exact: true } )
			.first()
			.waitFor( { state: 'visible', timeout: 20_000 } );
	} else {
		await block
			.locator( 'article h2, .acf-block-preview' )
			.first()
			.waitFor( { state: 'visible', timeout: 20_000 } );
	}

	return block;
}

const EDITOR_SETTINGS_SIDEBAR_SELECTORS = [
	'.interface-complementary-area',
	'.editor-sidebar',
	'.edit-post-sidebar',
].join( ', ' );

/**
 * @param {import('@playwright/test').Page} page
 * @return {Promise<boolean>}
 */
async function isEditorSettingsSidebarOpen( page ) {
	return page
		.locator( EDITOR_SETTINGS_SIDEBAR_SELECTORS )
		.first()
		.isVisible()
		.catch( () => false );
}

/**
 * Close the block inspector so editor screenshots use the full canvas width.
 *
 * WordPress versions differ: some expose "Close Settings", others only a pressed
 * Settings toolbar toggle or a generic Close control inside the sidebar.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function closeEditorSettingsSidebar( page ) {
	if ( ! ( await isEditorSettingsSidebarOpen( page ) ) ) {
		return;
	}

	await clickEditorSettingsCloseControl( page );
	await page
		.locator( EDITOR_SETTINGS_SIDEBAR_SELECTORS )
		.first()
		.waitFor( { state: 'hidden', timeout: 5_000 } )
		.catch( () => {} );
}

/**
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function clickEditorSettingsCloseControl( page ) {
	const closeSettingsButton = page.getByRole( 'button', {
		name: 'Close Settings',
	} );
	if ( await clickVisibleButton( closeSettingsButton ) ) {
		return;
	}

	const pressedSettingsToggle = page.getByRole( 'button', {
		name: /settings/i,
		pressed: true,
	} );
	if ( await clickVisibleButton( pressedSettingsToggle ) ) {
		return;
	}

	const sidebarCloseButton = page
		.locator( EDITOR_SETTINGS_SIDEBAR_SELECTORS )
		.getByRole( 'button', { name: /^Close$/i } )
		.first();
	if ( await sidebarCloseButton.isVisible().catch( () => false ) ) {
		await sidebarCloseButton.click();
	}
}

/**
 * @param {import('@playwright/test').Locator} button
 * @return {Promise<boolean>}
 */
async function clickVisibleButton( button ) {
	if ( ( await button.count() ) === 0 ) {
		return false;
	}

	if ( ! ( await button.first().isVisible() ) ) {
		return false;
	}

	await button.first().click();
	return true;
}

/**
 * Hide core meta boxes below the canvas so tall blocks are not covered on narrow viewports.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function hideEditorMetaBoxesForScreenshot( page ) {
	await page.evaluate( () => {
		const hideTargets = [
			'.edit-post-meta-boxes-area',
			'.edit-post-meta-boxes-main',
			'.interface-interface-skeleton__footer',
		];

		for ( const selector of hideTargets ) {
			document.querySelectorAll( selector ).forEach( ( element ) => {
				if ( element instanceof HTMLElement ) {
					element.style.display = 'none';
				}
			} );
		}
	} );
}

/**
 * Close the block sidebar and, on mobile, hide meta boxes before editor screenshots.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} [testInfo]
 * @return {Promise<void>}
 */
export async function prepareEditorCanvasForScreenshot( page, testInfo ) {
	await dismissStarterPatternModal( page );
	await closeEditorSettingsSidebar( page );

	if ( testInfo?.project?.name === 'mobile' ) {
		await hideEditorMetaBoxesForScreenshot( page );
	}
}

const DEFAULT_IMAGE_SETTLE_TIMEOUT_MS = 5_000;
const DEFAULT_SCROLL_INTO_VIEW_TIMEOUT_MS = 30_000;

/**
 * Browser-side: wait for `<img>` load + decode under a root node.
 * Passed into Playwright `evaluate` (locator or page). Does not cover CSS backgrounds.
 * The wait stays in this function because Playwright serializes only the evaluated function.
 *
 * @param {ParentNode} root
 * @param {number} timeoutMs
 * @return {Promise<void>}
 */
async function settleImagesInRootForScreenshot( root, timeoutMs ) {
	const images = [ ...root.querySelectorAll( 'img' ) ];

	await Promise.all(
		images.map(
			( image ) =>
				new Promise( ( resolve ) => {
					let hasSettled = false;
					const finish = () => {
						if ( hasSettled ) {
							return;
						}
						hasSettled = true;
						resolve( undefined );
					};
					const deadline = Date.now() + timeoutMs;

					const isImageReady = () =>
						image.complete && image.naturalWidth > 0;

					const waitForDecode = () => {
						if ( typeof image.decode !== 'function' ) {
							finish();
							return;
						}

						// decode() can hang on remote browsers; cap wait per image.
						Promise.race( [
							image.decode().catch( () => undefined ),
							new Promise( ( raceResolve ) => {
								window.setTimeout( raceResolve, timeoutMs );
							} ),
						] ).then( finish );
					};

					if ( isImageReady() ) {
						waitForDecode();
						return;
					}

					const onLoadOrError = () => {
						if ( isImageReady() ) {
							waitForDecode();
							return;
						}

						finish();
					};

					image.addEventListener( 'load', onLoadOrError, {
						once: true,
					} );
					image.addEventListener( 'error', onLoadOrError, {
						once: true,
					} );

					const pollForNaturalWidth = () => {
						if ( hasSettled ) {
							return;
						}

						if ( isImageReady() ) {
							waitForDecode();
							return;
						}

						if ( Date.now() >= deadline ) {
							finish();
							return;
						}

						window.requestAnimationFrame( pollForNaturalWidth );
					};

					window.requestAnimationFrame( pollForNaturalWidth );
					window.setTimeout( finish, timeoutMs );
				} )
		)
	);
}

/**
 * Apply screenshot-stability.css before measuring/snapping an element.
 *
 * Playwright `stylePath` injects that file only during `toHaveScreenshot`,
 * which is too late: snap would measure pre-stylePath layout, then capture
 * grows/shrinks by 1–2px when `display:block` (etc.) applies. Same file as
 * stylePath — not a second rule set.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<void>}
 */
async function ensureScreenshotStabilityStyles( page ) {
	if ( pagesWithScreenshotStabilityStyles.has( page ) ) {
		return;
	}

	for ( const cssPath of SCREENSHOT_STABILITY_CSS_PATHS ) {
		await page.addStyleTag( { path: cssPath } );
	}
	pagesWithScreenshotStabilityStyles.add( page );
}

/**
 * Frame that contains the locator’s matched element (main frame on the frontend;
 * editor canvas iframe for block previews). Locator has no `owner()` — that API
 * is on FrameLocator only.
 *
 * @param {import('@playwright/test').Locator} locator
 * @return {Promise<import('@playwright/test').Frame>}
 */
async function resolveLocatorOwnerFrame( locator ) {
	const page = locator.page();
	const elementHandle = await locator
		.first()
		.elementHandle()
		.catch( () => null );

	if ( ! elementHandle ) {
		return page.mainFrame();
	}

	const ownerFrame = await elementHandle.ownerFrame();
	await elementHandle.dispose();

	return ownerFrame ?? page.mainFrame();
}

/**
 * Inject stability CSS into the page and, when needed, the locator’s owner frame
 * (editor canvas iframe shots).
 *
 * @param {import('@playwright/test').Locator} locator
 * @return {Promise<void>}
 */
async function ensureScreenshotStabilityStylesForLocator( locator ) {
	const page = locator.page();
	await ensureScreenshotStabilityStyles( page );

	const ownerFrame = await resolveLocatorOwnerFrame( locator );
	if (
		ownerFrame !== page.mainFrame() &&
		! framesWithScreenshotStabilityStyles.has( ownerFrame )
	) {
		for ( const cssPath of SCREENSHOT_STABILITY_CSS_PATHS ) {
			await ownerFrame.addStyleTag( { path: cssPath } );
		}
		framesWithScreenshotStabilityStyles.add( ownerFrame );
	}
}

/**
 * Align the locator to integer CSS pixels for element screenshots.
 *
 * Applies screenshot-stability.css first (see ensureScreenshotStabilityStyles),
 * then capture-only:
 * 1) `translateY` so the top edge is on an integer pixel
 * 2) `min-height` / `min-width` set to `Math.ceil` of the *measured* box
 *
 * The ceil is derived from the live layout each run — not a magic pixel
 * constant — so real design size changes still change the screenshot size.
 * Call after settle, before `toHaveScreenshot`.
 *
 * @param {import('@playwright/test').Locator} locator
 * @return {Promise<void>}
 */
export async function snapLocatorToIntegerCssPixel( locator ) {
	await ensureScreenshotStabilityStylesForLocator( locator );
	await locator.evaluate( snapElementToIntegerCssPixel );
}

/**
 * Browser-side integer-pixel snap. Playwright serializes this function into the page,
 * so size snapping stays inside this function.
 *
 * @param {Element} element
 * @return {void}
 */
function snapElementToIntegerCssPixel( element ) {
	const FLOAT_EPSILON = 1e-6;
	const beforeSnap = element.getBoundingClientRect();
	const fractionalY = beforeSnap.top - Math.floor( beforeSnap.top );

	if ( fractionalY > FLOAT_EPSILON ) {
		element.style.setProperty(
			'transform',
			`translateY(${ -fractionalY }px)`,
			'important'
		);
	}

	const afterYSnap = element.getBoundingClientRect();
	const heightCeil = Math.ceil( afterYSnap.height - FLOAT_EPSILON );
	const widthCeil = Math.ceil( afterYSnap.width - FLOAT_EPSILON );

	if ( heightCeil > afterYSnap.height + FLOAT_EPSILON ) {
		element.style.setProperty( 'box-sizing', 'border-box', 'important' );
		element.style.setProperty(
			'min-height',
			`${ heightCeil }px`,
			'important'
		);
	}

	if ( widthCeil > afterYSnap.width + FLOAT_EPSILON ) {
		element.style.setProperty( 'box-sizing', 'border-box', 'important' );
		element.style.setProperty(
			'min-width',
			`${ widthCeil }px`,
			'important'
		);
	}
}

/**
 * Scroll a screenshot target into view and wait for descendant `<img>` elements
 * to finish loading and decode. Does not wait for CSS background images.
 *
 * @param {import('@playwright/test').Locator} locator
 * @param {{ perImageTimeoutMs?: number, scrollTimeoutMs?: number }} [options]
 * @return {Promise<void>}
 */
export async function settleLocatorForScreenshot( locator, options = {} ) {
	const perImageTimeoutMs =
		options.perImageTimeoutMs ?? DEFAULT_IMAGE_SETTLE_TIMEOUT_MS;
	const scrollTimeoutMs =
		options.scrollTimeoutMs ?? DEFAULT_SCROLL_INTO_VIEW_TIMEOUT_MS;

	await locator.scrollIntoViewIfNeeded( { timeout: scrollTimeoutMs } );

	await locator.evaluate(
		settleImagesInRootForScreenshot,
		perImageTimeoutMs
	);
}

/**
 * Collect layout metrics for ±1px screenshot-dimension triage.
 *
 * Enable with `E2E_DEBUG_SCREENSHOT_GEOMETRY=1`. Logs target box, images, and
 * key computed styles without changing capture behavior.
 *
 * @param {import('@playwright/test').Locator} locator
 * @param {string} label
 * @return {Promise<void>}
 */
export async function logScreenshotGeometry( locator, label ) {
	if ( process.env.E2E_DEBUG_SCREENSHOT_GEOMETRY !== '1' ) {
		return;
	}

	const geometry = await locator.evaluate( collectScreenshotGeometry );
	console.log(
		`[e2e] screenshot geometry (${ label }): ${ JSON.stringify( geometry ) }`
	);
}

/**
 * Browser-side geometry snapshot. Playwright serializes this function into the page,
 * so image mapping stays inside this function.
 *
 * @param {Element} element
 * @return {Record<string, unknown>}
 */
function collectScreenshotGeometry( element ) {
	const targetStyles = window.getComputedStyle( element );
	const targetRect = element.getBoundingClientRect();
	const images = [ ...element.querySelectorAll( 'img' ) ].map( ( image ) => {
		const imageRect = image.getBoundingClientRect();
		return {
			currentSrc: image.currentSrc,
			complete: image.complete,
			naturalWidth: image.naturalWidth,
			naturalHeight: image.naturalHeight,
			rect: {
				x: imageRect.x,
				y: imageRect.y,
				width: imageRect.width,
				height: imageRect.height,
			},
		};
	} );

	return {
		tagName: element.tagName,
		className: element.className,
		rect: {
			x: targetRect.x,
			y: targetRect.y,
			width: targetRect.width,
			height: targetRect.height,
			bottom: targetRect.bottom,
		},
		styles: {
			fontFamily: targetStyles.fontFamily,
			fontSize: targetStyles.fontSize,
			lineHeight: targetStyles.lineHeight,
			padding: targetStyles.padding,
			margin: targetStyles.margin,
		},
		images,
	};
}
