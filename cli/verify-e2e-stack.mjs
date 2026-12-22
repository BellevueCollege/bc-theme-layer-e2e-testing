import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
	getHostE2eBaseUrl,
	getMainSiteBaseUrl,
	getThemeContainerPath,
} from '../playwright/helpers/env.js';
import { getLoadedE2eConfig, getThemeRoot } from '../playwright/helpers/config.js';
import { spawnE2eWpCli } from '../playwright/helpers/wp-env-cli.js';

const projectRoot = getThemeRoot();
const verifyRelativePath =
	getLoadedE2eConfig().verifyPhp || 'tests/fixtures/e2e-verify-stack.php';
const VERIFY_FILE = `${ getThemeContainerPath() }/${ verifyRelativePath }`;

/**
 * @param {string[]} wpCliArgs
 * @return {import('node:child_process').SpawnSyncReturns<string>}
 */
function runWpCli( wpCliArgs ) {
	return spawnE2eWpCli( wpCliArgs, { encoding: 'utf8' } );
}

/**
 * @param {import('child_process').SpawnSyncReturns<string>} result
 * @return {string}
 */
function extractJsonLine( result ) {
	const combined = `${ result.stdout || '' }\n${ result.stderr || '' }`;
	const lines = combined
		.split( /\r?\n/ )
		.map( ( line ) => line.trim() )
		.filter( Boolean );
	const jsonLine = lines.find( ( line ) => line.startsWith( '{' ) );
	return jsonLine ?? lines[ lines.length - 1 ] ?? '';
}

/**
 * @param {string} siteUrl
 */
function verifySite( siteUrl ) {
	const verify = runWpCli( [
		'eval-file',
		VERIFY_FILE,
		`--url=${ siteUrl }`,
	] );

	if ( verify.status !== 0 ) {
		printVerifyFailures( verify );
		process.exit( 1 );
	}

	assertVerifySucceeded( verify );
}

/**
 * @param {import('node:child_process').SpawnSyncReturns<string>} verify
 * @return {void}
 */
function printVerifyFailures( verify ) {
	const payload = extractJsonLine( verify );
	console.error( '[e2e:verify] Stack verification failed.' );
	try {
		const parsed = JSON.parse( payload );
		if ( Array.isArray( parsed.failures ) ) {
			for ( const message of parsed.failures ) {
				console.error( `  - ${ message }` );
			}
			return;
		}
	} catch {
		// Fall through to raw CLI output.
	}

	console.error( payload || verify.stderr );
}

/**
 * @param {import('node:child_process').SpawnSyncReturns<string>} verify
 * @return {void}
 */
function assertVerifySucceeded( verify ) {
	let parsed;
	try {
		parsed = JSON.parse( extractJsonLine( verify ) );
	} catch {
		console.error( '[e2e:verify] Could not parse verify output.' );
		process.exit( 1 );
	}

	if ( ! parsed.ok ) {
		console.error( '[e2e:verify] Unexpected ok=false without exit code.' );
		process.exit( 1 );
	}
}

verifySite( getMainSiteBaseUrl() );
console.log( '[e2e:verify] Stack checks passed.' );

const extraVerifyScripts = getLoadedE2eConfig().extraVerifyScripts || [];
for ( const relativeScript of extraVerifyScripts ) {
	const result = spawnSync(
		process.execPath,
		[ path.join( projectRoot, relativeScript ) ],
		{ cwd: projectRoot, stdio: 'inherit', env: process.env }
	);
	if ( result.status !== 0 ) {
		process.exit( result.status ?? 1 );
	}
}
