/**
 * Playwright global setup: verify LambdaTest tunnel, seed e2e state, authenticate.
 */
import {
	ensureTunnelRunning,
	getLambdaTestPlaygroundBaseUrl,
	isLambdaTestRun,
	isTunnelAutoStartEnabled,
	stopLambdaTestTunnelContainer,
} from './lambdatest/connection.js';
import { getPlaywrightBaseUrl } from './helpers/env.js';
import { warmE2eSeedCachesFromDatabase } from './helpers/wp-cli.js';
import {
	remapAdminStorageStateForLambdaTest,
	runWordPressPlaywrightGlobalSetup,
} from './helpers/auth.js';

/**
 * @param {import('@playwright/test').FullConfig} config
 * @return {import('@playwright/test').FullConfig}
 */
function configWithHostE2eBaseUrl( config ) {
	const hostE2eUrl = getPlaywrightBaseUrl();

	return {
		...config,
		projects: config.projects.map( ( project ) => ( {
			...project,
			use: {
				...project.use,
				baseURL: hostE2eUrl,
			},
		} ) ),
	};
}

/**
 * @param {import('@playwright/test').FullConfig} config
 * @return {Promise<() => Promise<void>>}
 */
export default async function globalSetup( config ) {
	const startedTunnelInThisRun = await ensureLambdaTestTunnelIfNeeded();
	warmSeedCachesIfWpEnvIsRunning();

	console.log( '[e2e] Authenticating admin (wp-scripts global setup)…' );
	await runWordPressPlaywrightGlobalSetup( config, configWithHostE2eBaseUrl );
	await remapAdminSessionIfLambdaTest( config );

	return async () => {
		stopTunnelStartedByThisRun( startedTunnelInThisRun );
	};
}

/**
 * @return {Promise<boolean>}
 */
async function ensureLambdaTestTunnelIfNeeded() {
	if ( ! isLambdaTestRun() ) {
		return false;
	}

	console.log( '[e2e] Ensuring LambdaTest tunnel…' );
	const tunnelResult = await ensureTunnelRunning( {
		autoStart: isTunnelAutoStartEnabled(),
	} );
	return tunnelResult.startedTunnelInThisRun;
}

/**
 * @return {void}
 */
function warmSeedCachesIfWpEnvIsRunning() {
	if ( process.env.E2E_WPENV_RUNNING !== '1' ) {
		return;
	}

	console.log( '[e2e] Warming seed URL caches from database…' );
	warmE2eSeedCachesFromDatabase();
}

/**
 * @param {import('@playwright/test').FullConfig} config
 * @return {Promise<void>}
 */
async function remapAdminSessionIfLambdaTest( config ) {
	if ( ! isLambdaTestRun() ) {
		return;
	}

	const storageStatePath = config.projects[ 0 ].use.storageState;
	if ( typeof storageStatePath !== 'string' ) {
		throw new Error(
			'LambdaTest visual runs require projects[0].use.storageState to be a file path.'
		);
	}

	console.log(
		`[e2e] Remapping admin session for LambdaTest (${ getLambdaTestPlaygroundBaseUrl() })…`
	);
	await remapAdminStorageStateForLambdaTest( storageStatePath );
}

/**
 * @param {boolean} startedTunnelInThisRun
 * @return {void}
 */
function stopTunnelStartedByThisRun( startedTunnelInThisRun ) {
	if ( ! startedTunnelInThisRun ) {
		return;
	}

	console.log( '[e2e] Stopping LambdaTest tunnel started by this run…' );
	stopLambdaTestTunnelContainer();
}
