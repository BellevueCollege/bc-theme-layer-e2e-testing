/**
 * One browser context and page for a describe block.
 *
 * Use only for read-only checks. Tests that click, publish, or change
 * WordPress state should keep the per-test `page` fixture.
 */
import { installLambdaTestTunnelProxy } from '../lambdatest/proxy.js';
import { isLambdaTestRun } from '../lambdatest/connection.js';

const CONTEXT_OPTION_KEYS = [
	'baseURL',
	'viewport',
	'deviceScaleFactor',
	'locale',
	'timezoneId',
	'colorScheme',
	'reducedMotion',
	'ignoreHTTPSErrors',
	'storageState',
	'userAgent',
	'isMobile',
	'hasTouch',
];

/**
 * Build a context from the project's `use` options so screenshots match
 * the per-test `page` fixture.
 *
 * @param {import('@playwright/test').Browser} browser
 * @param {import('@playwright/test').TestInfo | import('@playwright/test').WorkerInfo} workerInfo
 * @return {Promise<{ context: import('@playwright/test').BrowserContext, page: import('@playwright/test').Page }>}
 */
export async function openSharedPage( browser, workerInfo ) {
	const use = workerInfo.project.use;
	const options = { ...( use.contextOptions ?? {} ) };

	for ( const key of CONTEXT_OPTION_KEYS ) {
		if ( use[ key ] !== undefined ) {
			options[ key ] = use[ key ];
		}
	}

	const context = await browser.newContext( options );
	if ( isLambdaTestRun() ) {
		await installLambdaTestTunnelProxy( context );
	}

	const page = await context.newPage();
	if ( use.actionTimeout ) {
		page.setDefaultTimeout( use.actionTimeout );
	}
	if ( use.navigationTimeout ) {
		page.setDefaultNavigationTimeout( use.navigationTimeout );
	}

	return { context, page };
}
