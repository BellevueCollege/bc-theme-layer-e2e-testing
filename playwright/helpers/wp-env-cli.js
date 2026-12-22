import { spawnSync } from 'node:child_process';
import {
	resolveWpEnvNodeEntryPath,
	WP_ENV_E2E_CONFIG,
} from './env.js';
import { getThemeRoot } from './config.js';

const projectRoot = getThemeRoot();
const wpEnvNodeEntry = resolveWpEnvNodeEntryPath( projectRoot );

/**
 * Run WP-CLI inside the e2e wp-env environment.
 *
 * @param {string[]} wpCliArguments WP-CLI arguments after the leading `wp`.
 * @param {import('node:child_process').SpawnSyncOptions} [options]
 * @return {import('node:child_process').SpawnSyncReturns<string>}
 */
export function spawnE2eWpCli( wpCliArguments, options = {} ) {
	return spawnSync(
		process.execPath,
		[
			wpEnvNodeEntry,
			'run',
			`--config=${ WP_ENV_E2E_CONFIG }`,
			'cli',
			'wp',
			...wpCliArguments,
		],
		{
			cwd: projectRoot,
			env: process.env,
			...options,
		}
	);
}
