import { spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	E2E_WP_PORT,
	getHostE2eBaseUrl,
	getMainSiteBaseUrl,
	isCiEnvironment,
	resolveWpEnvNodeEntryPath,
	WP_ENV_E2E_CONFIG,
	WP_ENV_E2E_READY_LOG,
	WP_ENV_MARIADB_IMAGE,
} from '../playwright/helpers/env.js';
import { generateWpEnvE2eConfig } from './generate-wp-env-e2e.mjs';
import { getLoadedE2eConfig, getThemeRoot } from '../playwright/helpers/config.js';
import { spawnE2eWpCli } from '../playwright/helpers/wp-env-cli.js';
import { clearE2eRuntimeCache } from '../playwright/helpers/wp-cli.js';

const cliDirectory = path.dirname( fileURLToPath( import.meta.url ) );
const projectRoot = getThemeRoot();
const wpEnvNodeEntry = resolveWpEnvNodeEntryPath( projectRoot );
const afterStartScriptPath = path.join( cliDirectory, 'run-wp-env-after-start.mjs' );

const WP_ENV_START_MAX_ATTEMPTS = isCiEnvironment() ? 3 : 1;
const DOCKER_PULL_MAX_ATTEMPTS = 3;
const DOCKER_PULL_RETRY_DELAY_MS = 10_000;
const WP_ENV_CLI_READY_ATTEMPTS = 30;
const WP_ENV_CLI_READY_DELAY_MS = 2_000;
const E2E_PORT_PROBE_TIMEOUT_MS = 500;

/**
 * @param {string[]} wpEnvArgs
 * @param {import('child_process').SpawnSyncOptions} [options]
 */
function runWpEnvSync( wpEnvArgs, options = {} ) {
	return spawnSync( process.execPath, [ wpEnvNodeEntry, ...wpEnvArgs ], {
		cwd: projectRoot,
		env: process.env,
		...options,
	} );
}

/**
 * @param {string[]} wpCliArgs
 * @param {import('child_process').SpawnSyncOptions} [options]
 */
function runWpCliSync( wpCliArgs, options = {} ) {
	return spawnE2eWpCli( wpCliArgs, options );
}

/**
 * @param {number} delayMs
 */
function pauseBeforeRetry( delayMs ) {
	if ( process.platform === 'win32' ) {
		const pings = Math.max( 2, Math.ceil( delayMs / 1000 ) + 1 );
		spawnSync( 'ping', [ '127.0.0.1', '-n', String( pings ) ], {
			stdio: 'ignore',
		} );
		return;
	}

	spawnSync( 'sleep', [ String( Math.ceil( delayMs / 1000 ) ) ], {
		stdio: 'ignore',
	} );
}

/**
 * @param {string} output
 * @return {string}
 */
function extractLastMeaningfulLine( output ) {
	const lines = ( output || '' )
		.split( /\r?\n/ )
		.map( ( line ) => line.trim() )
		.filter( Boolean );

	return lines[ lines.length - 1 ] ?? '';
}

/**
 * @return {boolean}
 */
function isWpEnvCliReachable() {
	const probe = runWpCliSync(
		[ 'option', 'get', 'siteurl', `--url=${ getMainSiteBaseUrl() }` ],
		{ encoding: 'utf8' }
	);

	return probe.status === 0;
}

/**
 * @return {boolean}
 */
function isE2eStackReady() {
	const readySite =
		getLoadedE2eConfig().stackReadySite === 'main'
			? getMainSiteBaseUrl()
			: getHostE2eBaseUrl();
	const probe = runWpCliSync(
		[
			'eval',
			String( getLoadedE2eConfig().stackReadyEval ),
			`--url=${ readySite }`,
		],
		{ encoding: 'utf8' }
	);

	if ( probe.status !== 0 ) {
		return false;
	}

	return extractLastMeaningfulLine( probe.stdout ) === '1';
}

/**
 * @param {number} port
 * @return {Promise<boolean>}
 */
function isLocalPortAcceptingConnections( port ) {
	return new Promise( ( resolve ) => {
		const socket = new net.Socket();
		socket.setTimeout( E2E_PORT_PROBE_TIMEOUT_MS );
		socket.once( 'connect', () => {
			socket.destroy();
			resolve( true );
		} );
		socket.once( 'timeout', () => {
			socket.destroy();
			resolve( false );
		} );
		socket.once( 'error', () => {
			resolve( false );
		} );
		socket.connect( port, '127.0.0.1' );
	} );
}

/**
 * Fail fast when another process (e.g. Sitka wp-env) already owns the shared e2e port.
 */
async function assertE2ePortAvailableForNewStack() {
	const portInUse = await isLocalPortAcceptingConnections( E2E_WP_PORT );
	if ( ! portInUse ) {
		return;
	}

	console.error(
		`[e2e] Port ${ E2E_WP_PORT } is already in use but this project's wp-env CLI is not reachable.\n` +
			'[e2e] Bellevue and Sitka e2e stacks share port 8889 — stop the other stack first:\n' +
			'  - In the other theme repo: npm run env:e2e:stop\n' +
			'  - Or stop the conflicting Docker containers, then retry.'
	);
	process.exit( 1 );
}

/**
 * @return {boolean}
 */
function waitForWpEnvCliReady() {
	for ( let attempt = 1; attempt <= WP_ENV_CLI_READY_ATTEMPTS; attempt++ ) {
		if ( isWpEnvCliReachable() ) {
			return true;
		}
		pauseBeforeRetry( WP_ENV_CLI_READY_DELAY_MS );
	}

	return false;
}

/**
 * @param {string} imageRef
 * @return {boolean}
 */
function hasLocalDockerImage( imageRef ) {
	const inspect = spawnSync( 'docker', [ 'image', 'inspect', imageRef ], {
		cwd: projectRoot,
		stdio: 'ignore',
	} );

	return inspect.status === 0;
}

function printDockerRegistryPullHelp() {
	console.error(
		'[e2e] Could not pull required Docker images (often DNS or VPN blocking Docker Hub / CloudFront).\n' +
			`[e2e] Missing image: ${ WP_ENV_MARIADB_IMAGE } (and wp-env will also need WordPress images).\n` +
			'[e2e] Fixes:\n' +
			'  - Restore internet DNS (corporate DNS timeouts break production.cloudfront.docker.com).\n' +
			'  - Rancher Desktop / Docker Desktop: retry on a stable network;\n' +
			'    set engine DNS to 1.1.1.1 or 8.8.8.8 if needed.\n' +
			`  - When online: docker pull ${ WP_ENV_MARIADB_IMAGE }\n` +
			'  - Avoid `npm run env:e2e:destroy` unless necessary; it removes images and forces a full re-pull.\n' +
			'  - Use `npm run env:e2e:stop` + `npm run env:e2e:start` to reuse cached images.'
	);
}

/**
 * Ensure MariaDB is present locally before wp-env compose tries to pull (CI + fresh destroy).
 *
 * @return {boolean} True when the image exists locally or was pulled successfully.
 */
function warmWpEnvDockerImages() {
	if ( hasLocalDockerImage( WP_ENV_MARIADB_IMAGE ) ) {
		console.log( `[e2e] ${ WP_ENV_MARIADB_IMAGE } already present locally.` );
		return true;
	}

	for ( let attempt = 1; attempt <= DOCKER_PULL_MAX_ATTEMPTS; attempt++ ) {
		console.log(
			`[e2e] Pulling ${ WP_ENV_MARIADB_IMAGE } (attempt ${ attempt }/${ DOCKER_PULL_MAX_ATTEMPTS })…`
		);

		const pullResult = spawnSync( 'docker', [ 'pull', WP_ENV_MARIADB_IMAGE ], {
			cwd: projectRoot,
			stdio: 'inherit',
			env: process.env,
		} );

		if ( pullResult.status === 0 ) {
			return true;
		}

		if ( attempt < DOCKER_PULL_MAX_ATTEMPTS ) {
			pauseBeforeRetry( DOCKER_PULL_RETRY_DELAY_MS );
		}
	}

	return false;
}

/**
 * @return {boolean}
 */
function startWpEnvE2eProcess() {
	for ( let attempt = 1; attempt <= WP_ENV_START_MAX_ATTEMPTS; attempt++ ) {
		if ( attempt > 1 ) {
			console.log(
				`[e2e] Retrying wp-env start (attempt ${ attempt }/${ WP_ENV_START_MAX_ATTEMPTS })…`
			);
			pauseBeforeRetry( DOCKER_PULL_RETRY_DELAY_MS );
		}

		const startResult = runWpEnvSync(
			[ 'start', `--config=${ WP_ENV_E2E_CONFIG }` ],
			{ stdio: 'inherit' }
		);

		if ( startResult.status === 0 ) {
			return true;
		}

		if ( startResult.error ) {
			console.error(
				`[e2e] Failed to run wp-env: ${ startResult.error.message }`
			);
		}
	}

	return false;
}

/**
 * Drop and reinstall the database without running wp-env lifecycle scripts.
 *
 * `wp-env reset` replaces the previous database so fixture edits cannot linger.
 * after-start seeding runs only after this process exits, because lifecycle
 * hooks invoke wp-env run while the parent command is still active.
 */
function resetWpEnvDatabase() {
	console.log( '[e2e] Resetting the WordPress database…' );
	const resetResult = runWpEnvSync(
		[ 'reset', `--config=${ WP_ENV_E2E_CONFIG }`, '--scripts=false' ],
		{ stdio: 'inherit' }
	);

	if ( resetResult.status !== 0 ) {
		if ( resetResult.error ) {
			console.error(
				`[e2e] Failed to reset wp-env: ${ resetResult.error.message }`
			);
		}
		process.exit( resetResult.status ?? 1 );
	}
}

/**
 * @param {string[]} [extraArgs]
 */
function runAfterStartSeeding( extraArgs = [] ) {
	const seedResult = spawnSync(
		process.execPath,
		[ afterStartScriptPath, ...extraArgs ],
		{
			cwd: projectRoot,
			env: process.env,
			stdio: 'inherit',
		}
	);

	if ( seedResult.status !== 0 ) {
		process.exit( seedResult.status ?? 1 );
	}
}

await startE2eWpEnv();

/**
 * @return {Promise<void>}
 */
async function startE2eWpEnv() {
	console.log( '[e2e] Resolving plugins and starting wp-env…' );
	await generateWpEnvE2eConfig();
	await ensureWpEnvCliReachable();
	resetWpEnvDatabase();
	clearE2eRuntimeCache();
	runAfterStartAndVerify();
	console.log( WP_ENV_E2E_READY_LOG );
}

/**
 * @return {Promise<void>}
 */
async function ensureWpEnvCliReachable() {
	if ( isWpEnvCliReachable() ) {
		console.log( '[e2e] wp-env containers already running.' );
		return;
	}

	await assertE2ePortAvailableForNewStack();
	startFreshWpEnvStack();
}

/**
 * @return {void}
 */
function startFreshWpEnvStack() {
	if ( ! warmWpEnvDockerImages() ) {
		printDockerRegistryPullHelp();
		process.exit( 1 );
	}

	if ( ! startWpEnvE2eProcess() ) {
		if ( ! hasLocalDockerImage( WP_ENV_MARIADB_IMAGE ) ) {
			printDockerRegistryPullHelp();
		}
		process.exit( 1 );
	}

	if ( waitForWpEnvCliReady() ) {
		return;
	}

	console.error(
		'[e2e] wp-env CLI is not running; cannot run after-start seeding.'
	);
	process.exit( 1 );
}

/**
 * @return {void}
 */
function runAfterStartAndVerify() {
	console.log( '[e2e] Running after-start bootstrap and seeds…' );
	runAfterStartSeeding();

	if ( ! isE2eStackReady() ) {
		console.error(
			'[e2e] E2E stack is not ready after start (theme or ACF). ' +
				'Try: npm run env:e2e:destroy && npm run env:e2e:start'
		);
		process.exit( 1 );
	}

	runStackVerification();
}

/**
 * @return {void}
 */
function runStackVerification() {
	const verifyScript = path.join( cliDirectory, 'verify-e2e-stack.mjs' );
	const verifyResult = spawnSync( process.execPath, [ verifyScript ], {
		cwd: projectRoot,
		stdio: 'inherit',
		env: process.env,
	} );

	if ( verifyResult.status !== 0 ) {
		process.exit( verifyResult.status ?? 1 );
	}
}
