/**
 * Playwright config factory extending @wordpress/scripts defaults.
 *
 * WordPress runs in wp-env on port 8889. Functional and @aria tests use host
 * Chromium. @visual tests connect to LambdaTest Linux Chrome when E2E_LAMBDATEST=1.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig } from '@playwright/test';
import baseConfig from '@wordpress/scripts/config/playwright.config.js';
import {
	getLambdaTestPlaygroundBaseUrl,
	getLambdaTestWsEndpoint,
	isLambdaTestRun,
} from './lambdatest/connection.js';
import {
	getPlaywrightBaseUrl,
	isCiEnvironment,
	WP_ENV_E2E_READY_LOG,
} from './helpers/env.js';
import {
	getLibraryRoot,
	getLoadedE2eConfig,
	getThemeRoot,
} from './helpers/config.js';
import { VIEWPORT_PROJECTS } from './policy/viewports.js';
import { SCREENSHOT_MAX_DIFF_PIXEL_RATIO } from './policy/screenshot.js';
import { assertVisualBaselineUpdateAllowed } from '../cli/guard-visual-baseline-update.mjs';

assertVisualBaselineUpdateAllowed();

// wp-scripts may already have set WP_BASE_URL to localhost from wp-env.
process.env.WP_BASE_URL = getPlaywrightBaseUrl();

const require = createRequire( import.meta.url );
const libraryRoot = getLibraryRoot();
const globalSetupPath = require.resolve(
	'bc-theme-layer-e2e-testing/global-setup',
	{ paths: [ getThemeRoot() ] }
);

const E2E_BASE_URL = getPlaywrightBaseUrl();
const useRunningWpEnv = process.env.E2E_WPENV_RUNNING === '1';
const isCi = isCiEnvironment();
const artifactsPath =
	process.env.WP_ARTIFACTS_PATH ?? path.join( getThemeRoot(), 'artifacts' );
const junitOutputFile = isLambdaTestRun()
	? path.join( artifactsPath, 'junit', 'visual-junit.xml' )
	: path.join( artifactsPath, 'junit', 'functional-junit.xml' );

const screenshotStylePaths = [
	path.join( libraryRoot, 'playwright/css/screenshot-stability.css' ),
];
const extraScreenshotCss = getLoadedE2eConfig().extraScreenshotCss;
if ( typeof extraScreenshotCss === 'string' && extraScreenshotCss !== '' ) {
	screenshotStylePaths.push( path.join( getThemeRoot(), extraScreenshotCss ) );
}

/**
 * @return {import('@playwright/test').PlaywrightTestConfig}
 */
export function createPlaywrightConfig() {
	/** @type {import('@playwright/test').PlaywrightTestConfig} */
	const config = {
		...baseConfig,
		globalSetup: globalSetupPath,
		testDir: './tests/e2e',
		timeout: isLambdaTestRun() ? 180_000 : baseConfig.timeout,
		workers: 1,
		expect: buildScreenshotExpectConfig(),
		reporter: buildPlaywrightReporters(),
		webServer: buildWpEnvWebServer(),
		use: buildPlaywrightUseConfig(),
		projects: [ ...VIEWPORT_PROJECTS ],
	};

	if ( isLambdaTestRun() ) {
		config.use = {
			...config.use,
			...buildLambdaTestUseConfig(),
		};
	}

	return defineConfig( config );
}

/**
 * @return {import('@playwright/test').PlaywrightTestConfig['expect']}
 */
function buildScreenshotExpectConfig() {
	return {
		...baseConfig.expect,
		toHaveScreenshot: {
			...baseConfig.expect?.toHaveScreenshot,
			animations: 'disabled',
			caret: 'hide',
			maxDiffPixelRatio: SCREENSHOT_MAX_DIFF_PIXEL_RATIO,
			scale: 'css',
			stylePath: screenshotStylePaths,
		},
	};
}

/**
 * @return {import('@playwright/test').PlaywrightTestConfig['reporter']}
 */
function buildPlaywrightReporters() {
	if ( isCi ) {
		return [ [ 'list' ], [ 'junit', { outputFile: junitOutputFile } ] ];
	}

	return [ [ 'list' ], [ 'html' ] ];
}

/**
 * @return {import('@playwright/test').PlaywrightTestConfig['webServer']}
 */
function buildWpEnvWebServer() {
	if ( useRunningWpEnv ) {
		return undefined;
	}

	return {
		command: 'bc-e2e env-start',
		stdout: 'pipe',
		reuseExistingServer: ! isCi,
		timeout: 300_000,
		wait: {
			stdout: new RegExp(
				WP_ENV_E2E_READY_LOG.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' )
			),
		},
	};
}

/**
 * @return {import('@playwright/test').PlaywrightTestConfig['use']}
 */
function buildPlaywrightUseConfig() {
	return {
		...baseConfig.use,
		baseURL: E2E_BASE_URL,
		deviceScaleFactor: 1,
		...( isLambdaTestRun() || isCi ? {} : { channel: 'chrome' } ),
	};
}

/**
 * @return {import('@playwright/test').PlaywrightTestConfig['use']}
 */
function buildLambdaTestUseConfig() {
	return {
		baseURL: getLambdaTestPlaygroundBaseUrl(),
		actionTimeout: 60_000,
		navigationTimeout: 30_000,
		video: 'off',
		connectOptions: {
			wsEndpoint: getLambdaTestWsEndpoint(),
		},
	};
}

export default createPlaywrightConfig();
