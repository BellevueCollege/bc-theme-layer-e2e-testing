/**
 * Playwright test fixture extending @wordpress/e2e-test-utils-playwright.
 */
import { test as base, expect } from '@wordpress/e2e-test-utils-playwright';
import { installLambdaTestTunnelProxy } from './lambdatest/proxy.js';
import { isLambdaTestRun } from './lambdatest/connection.js';

export const test = base.extend( {
	context: async ( { context }, use ) => {
		if ( isLambdaTestRun() ) {
			await installLambdaTestTunnelProxy( context );
		}

		await use( context );
	},
} );

export { expect };
