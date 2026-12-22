/** Tablet and mobile functional runs only execute @viewport and @visual tests. */
const NARROW_VIEWPORT_GREP = /@viewport|@visual/;

/**
 * Keep @desktop-only snapshots off tablet and mobile so LambdaTest does not
 * schedule tests that would always skip.
 */
const NARROW_VIEWPORT_GREP_INVERT = /@desktop-only/;

/**
 * Desktop collects every test except @narrow-only. Those cases belong on
 * tablet and mobile; collecting them on desktop would record a skip in JUnit.
 */
const DESKTOP_GREP_INVERT = /@narrow-only/;

/**
 * Desktop width must clear Bootstrap xxl (1400px) and theme mins (1385px hero, 1440px
 * header) so full-page @visual shots include layouts such as Discover Campus xxl centering.
 */
const DESKTOP_VIEWPORT = { width: 1440, height: 900 };

/** Host and LambdaTest visual projects (same viewports for functional and @visual). */
export const VIEWPORT_PROJECTS = [
	{
		name: 'desktop',
		grepInvert: DESKTOP_GREP_INVERT,
		use: { viewport: DESKTOP_VIEWPORT },
	},
	{
		name: 'tablet',
		grep: NARROW_VIEWPORT_GREP,
		grepInvert: NARROW_VIEWPORT_GREP_INVERT,
		use: { viewport: { width: 768, height: 1024 } },
	},
	{
		name: 'mobile',
		grep: NARROW_VIEWPORT_GREP,
		grepInvert: NARROW_VIEWPORT_GREP_INVERT,
		use: { viewport: { width: 375, height: 812 } },
	},
];

/**
 * Skip tablet and mobile copies of block editor and ARIA tests when those
 * tests are still scheduled (prefer @desktop-only + project grep so JUnit
 * does not report skips).
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @return {void}
 */
export function skipDuplicateBlockViewport( testInfo ) {
	const titlePath = testInfo.titlePath.join( ' ' );

	if ( titlePath.includes( '@visual' ) ) {
		return;
	}

	if ( process.env.E2E_LAMBDATEST === '1' || testInfo.project.name === 'desktop' ) {
		return;
	}

	if ( titlePath.includes( 'Accessibility' ) ) {
		return;
	}

	if ( titlePath.includes( 'Frontend' ) && ! titlePath.includes( '@aria' ) ) {
		return;
	}

	testInfo.skip(
		true,
		'Block editor and ARIA tree match desktop. Layout screenshots and axe still run here.'
	);
}

/**
 * ACF block editor previews hydrate on LambdaTest Linux Chrome; host Chrome often
 * leaves an empty preview shell, so baselines are captured and compared on LT only.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @return {void}
 */
export function skipEditorBlockVisualUnlessLambdaTest( testInfo ) {
	if ( ! testInfo.title.includes( '@visual' ) ) {
		return;
	}

	if ( ! testInfo.titlePath.join( ' ' ).includes( 'Editor' ) ) {
		return;
	}

	if ( process.env.E2E_LAMBDATEST === '1' ) {
		return;
	}

	testInfo.skip(
		true,
		'Editor block @visual runs on LambdaTest only (use npm run test:e2e:visual:update on LT).'
	);
}
