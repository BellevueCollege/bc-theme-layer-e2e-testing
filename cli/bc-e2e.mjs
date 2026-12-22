#!/usr/bin/env node
/**
 * Shared e2e CLI. Run from the consuming theme root.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getThemeRoot } from '../playwright/helpers/config.js';

const cliDirectory = path.dirname( fileURLToPath( import.meta.url ) );
const themeRoot = getThemeRoot();

const COMMANDS = {
	'env-generate': 'generate-wp-env-e2e.mjs',
	'env-start': 'start-wp-env-e2e.mjs',
	'env-reseed': 'reseed-wp-env-e2e.mjs',
	'env-verify': 'verify-e2e-stack.mjs',
	'tunnel-ensure': 'lambdatest-tunnel.mjs',
	'tunnel-start': 'lambdatest-tunnel.mjs',
	'tunnel-detached': 'lambdatest-tunnel.mjs',
	'tunnel-wait': 'lambdatest-tunnel.mjs',
	'tunnel-stop': 'lambdatest-tunnel.mjs',
	'print-chrome-version': 'print-lambdatest-chrome-version.mjs',
	'rank-junit': 'rank-junit-durations.mjs',
	'verify-viewport-tags': 'verify-e2e-viewport-tags.mjs',
	'verify-junit-skips': 'verify-e2e-junit-skips.mjs',
};

const TUNNEL_SUBCOMMAND = {
	'tunnel-ensure': 'ensure',
	'tunnel-start': 'start',
	'tunnel-detached': 'detached',
	'tunnel-wait': 'wait',
	'tunnel-stop': 'stop',
};

if ( ! String( process.env.NODE_OPTIONS || '' ).includes( '--preserve-symlinks' ) ) {
	process.env.NODE_OPTIONS = `${ process.env.NODE_OPTIONS || '' } --preserve-symlinks`.trim();
}

const commandName = process.argv[ 2 ];
const commandArgs = process.argv.slice( 3 );

if ( ! commandName || ! COMMANDS[ commandName ] ) {
	console.error(
		`Usage: bc-e2e <${ Object.keys( COMMANDS ).join( '|' ) }> [args]`
	);
	process.exit( 1 );
}

const scriptPath = path.join( cliDirectory, COMMANDS[ commandName ] );
const scriptArgs = TUNNEL_SUBCOMMAND[ commandName ]
	? [ TUNNEL_SUBCOMMAND[ commandName ], ...commandArgs ]
	: commandArgs;

const result = spawnSync( process.execPath, [ scriptPath, ...scriptArgs ], {
	cwd: themeRoot,
	stdio: 'inherit',
	env: process.env,
} );

process.exit( result.status ?? 1 );
