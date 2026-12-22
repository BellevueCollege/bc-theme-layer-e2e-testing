import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
	getHostE2eBaseUrl,
	getMainSiteBaseUrl,
	WP_ENV_E2E_AFTER_START_PLAN,
} from '../playwright/helpers/env.js';
import { getLoadedE2eConfig, getThemeRoot } from '../playwright/helpers/config.js';
import { runE2eCli } from '../playwright/helpers/wp-cli.js';

const projectRoot = getThemeRoot();

/**
 * @return {{ wpCliCommands: string[], idempotentWpCliCommands: string[] }}
 */
function loadAfterStartPlan() {
	const planPath = path.join( projectRoot, WP_ENV_E2E_AFTER_START_PLAN );
	const plan = JSON.parse( readFileSync( planPath, 'utf8' ) );

	if ( ! Array.isArray( plan.wpCliCommands ) ) {
		throw new Error(
			`Invalid ${ WP_ENV_E2E_AFTER_START_PLAN }: expected wpCliCommands array.`
		);
	}

	return {
		wpCliCommands: plan.wpCliCommands,
		idempotentWpCliCommands: Array.isArray( plan.idempotentWpCliCommands )
			? plan.idempotentWpCliCommands
			: [],
	};
}

/**
 * @param {string[]} wpCliCommands
 * @param {string} phaseLabel
 */
function runWpCliCommandList( wpCliCommands, phaseLabel ) {
	if ( wpCliCommands.length === 0 ) {
		return;
	}

	console.log(
		`[e2e] After-start (${ phaseLabel }): running ${ wpCliCommands.length } WP-CLI steps…`
	);

	for ( let index = 0; index < wpCliCommands.length; index++ ) {
		const stepNumber = index + 1;
		const wpCliCommand = wpCliCommands[ index ];
		const stepLabel = wpCliCommand.split( ' ' ).slice( 0, 3 ).join( ' ' );
		console.log(
			`[e2e] After-start (${ phaseLabel } ${ stepNumber }/${ wpCliCommands.length }): ${ stepLabel }…`
		);
		runE2eCli( wpCliCommand );
	}
}

const runMode = process.argv.includes( '--idempotent-only' )
	? 'idempotent'
	: 'all';

if ( getLoadedE2eConfig().multisite ) {
	const mainSiteUrl = getMainSiteBaseUrl();
	const subsiteUrl = getHostE2eBaseUrl();
	const sitePath = String( getLoadedE2eConfig().sitePath || '' ).replace(
		/^\/+|\/+$/g,
		''
	);
	const listedUrls = runE2eCli(
		`wp site list --field=url --url=${ mainSiteUrl }`,
		{ url: mainSiteUrl }
	)
		.trim()
		.split( /\r?\n/ )
		.map( ( siteUrl ) => siteUrl.replace( /\/$/, '' ) );

	if ( ! listedUrls.includes( subsiteUrl ) ) {
		runE2eCli(
			`wp site create --slug=${ sitePath } --title="E2E Department" --url=${ mainSiteUrl }`,
			{ url: mainSiteUrl }
		);
	}
}

const { wpCliCommands, idempotentWpCliCommands } = loadAfterStartPlan();

const runIdempotentFirst = Boolean( getLoadedE2eConfig().idempotentFirst );

if ( runIdempotentFirst && ( runMode === 'idempotent' || runMode === 'all' ) ) {
	runWpCliCommandList( idempotentWpCliCommands, 'idempotent' );
}

if ( runMode === 'all' ) {
	runWpCliCommandList( wpCliCommands, 'integration' );
}

if ( ! runIdempotentFirst && ( runMode === 'idempotent' || runMode === 'all' ) ) {
	runWpCliCommandList( idempotentWpCliCommands, 'idempotent' );
}
