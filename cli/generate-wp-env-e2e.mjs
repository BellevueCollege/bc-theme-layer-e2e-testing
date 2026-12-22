import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	E2E_WP_ENV_PHP_VERSION,
	E2E_WP_PORT,
	WP_ENV_E2E_AFTER_START_PLAN,
	WP_ENV_E2E_CONFIG,
	formatRewriteStructureForHostShell,
	getHostE2eBaseUrl,
	getMainSiteBaseUrl,
} from '../playwright/helpers/env.js';
import {
	getLibraryRoot,
	getLoadedE2eConfig,
	getThemeRoot,
} from '../playwright/helpers/config.js';
import {
	resolveE2ePlugins,
	resolveMappedThemes,
} from './resolve-plugin.mjs';

/**
 * @param {import('./resolve-plugin.mjs').ResolvedE2ePlugin[]} resolvedPlugins
 * @param {'main'|'subsite'} site
 * @return {string[]}
 */
function buildPluginActivationCommands( resolvedPlugins, site ) {
	const siteUrl = site === 'main' ? getMainSiteBaseUrl() : getHostE2eBaseUrl();

	return resolvedPlugins
		.filter(
			( plugin ) =>
				plugin.activateBootstrapPath &&
				plugin.activateOn.includes( site )
		)
		.map(
			( plugin ) =>
				`wp plugin activate ${ plugin.activateBootstrapPath } --url=${ siteUrl }`
		);
}

/**
 * @param {{ file: string, site?: 'main'|'subsite' }} seedCommand
 * @return {string}
 */
function formatSeedCommand( seedCommand ) {
	const config = getLoadedE2eConfig();
	const siteUrl =
		seedCommand.site === 'main' ? getMainSiteBaseUrl() : getHostE2eBaseUrl();
	const themePath = `/var/www/html/wp-content/themes/${ config.themeSlug }`;

	return `wp eval-file ${ themePath }/${ seedCommand.file } --url=${ siteUrl }`;
}

/**
 * @param {import('./resolve-plugin.mjs').ResolvedE2ePlugin[]} resolvedPlugins
 * @return {string[]}
 */
function buildAfterStartWpCliCommands( resolvedPlugins ) {
	const config = getLoadedE2eConfig();
	const sites = config.multisite ? [ 'main', 'subsite' ] : [ 'main' ];
	const commands = [];

	for ( const site of sites ) {
		commands.push( ...buildPluginActivationCommands( resolvedPlugins, site ) );
	}

	commands.push( ...buildThemeActivationCommands( config ) );
	commands.push( ...buildRewriteCommands( sites ) );

	for ( const seedCommand of config.afterStartSeedCommands || [] ) {
		commands.push( formatSeedCommand( seedCommand ) );
	}

	return commands;
}

/**
 * @param {Record<string, unknown>} config
 * @return {string[]}
 */
function buildThemeActivationCommands( config ) {
	if ( config.multisite ) {
		return [
			`wp theme activate ${ config.mainThemeSlug } --url=${ getMainSiteBaseUrl() }`,
			`wp theme activate ${ config.themeSlug } --url=${ getHostE2eBaseUrl() }`,
		];
	}

	return [
		`wp theme activate ${ config.themeSlug } --url=${ getMainSiteBaseUrl() }`,
	];
}

/**
 * @param {Array<'main'|'subsite'>} sites
 * @return {string[]}
 */
function buildRewriteCommands( sites ) {
	const rewriteStructure = formatRewriteStructureForHostShell();
	const commands = [];

	for ( const site of sites ) {
		const siteUrl = site === 'main' ? getMainSiteBaseUrl() : getHostE2eBaseUrl();
		commands.push(
			`wp rewrite structure ${ rewriteStructure } --hard --url=${ siteUrl }`
		);
		commands.push( `wp rewrite flush --url=${ siteUrl }` );
	}

	return commands;
}

/**
 * @return {string[]}
 */
function buildIdempotentAfterStartWpCliCommands() {
	const config = getLoadedE2eConfig();
	return ( config.idempotentSeedCommands || [] ).map( formatSeedCommand );
}

/**
 * @param {import('./resolve-plugin.mjs').ResolvedE2ePlugin[]} resolvedPlugins
 * @param {Record<string, string>} mappedThemeHostPaths
 * @return {Record<string, unknown>}
 */
function buildWpEnvConfig( resolvedPlugins, mappedThemeHostPaths ) {
	const config = getLoadedE2eConfig();

	return {
		$schema: 'https://schemas.wp.org/trunk/wp-env.json',
		testsEnvironment: false,
		multisite: Boolean( config.multisite ),
		port: E2E_WP_PORT,
		core: null,
		phpVersion: E2E_WP_ENV_PHP_VERSION,
		plugins: buildWpEnvPluginList( resolvedPlugins ),
		config: {
			WP_DEBUG: true,
			WP_DEBUG_LOG: true,
			WP_DEBUG_DISPLAY: false,
			SCRIPT_DEBUG: false,
			DISABLE_WP_CRON: true,
			WP_HOME: getMainSiteBaseUrl(),
			WP_SITEURL: getMainSiteBaseUrl(),
		},
		mappings: buildWpEnvMappings( mappedThemeHostPaths ),
	};
}

/**
 * @param {import('./resolve-plugin.mjs').ResolvedE2ePlugin[]} resolvedPlugins
 * @return {string[]}
 */
function buildWpEnvPluginList( resolvedPlugins ) {
	const plugins = [];

	for ( const plugin of resolvedPlugins ) {
		if ( plugin.mountHostPath ) {
			plugins.push( plugin.mountHostPath );
			continue;
		}

		if ( plugin.blueprintInstallUrl ) {
			plugins.push( plugin.blueprintInstallUrl );
		}
	}

	return plugins;
}

/**
 * @param {Record<string, string>} mappedThemeHostPaths
 * @return {Record<string, string>}
 */
function buildWpEnvMappings( mappedThemeHostPaths ) {
	const config = getLoadedE2eConfig();
	const projectRoot = getThemeRoot();
	const libraryRoot = getLibraryRoot();

	return {
		'wp-content/bc-e2e-library': path.join( libraryRoot, 'wordpress' ),
		'wp-content/mu-plugins/bc-e2e-testing.php': path.join(
			libraryRoot,
			'wordpress/mu-plugin/bc-e2e-testing.php'
		),
		'wp-content/mu-plugins/e2e-seed-endpoint.php': path.join(
			projectRoot,
			config.muPluginShim || 'tests/e2e/mu-plugins/e2e-seed-endpoint.php'
		),
		[ `wp-content/themes/${ config.themeSlug }` ]: projectRoot,
		...mappedThemeHostPaths,
	};
}

/**
 * Resolve plugins and write `.wp-env.e2e.json` at the theme root.
 *
 * @return {Promise<string>} Absolute path to the generated config file.
 */
export async function generateWpEnvE2eConfig() {
	const projectRoot = getThemeRoot();
	const resolvedPlugins = await resolveE2ePlugins();
	const mappedThemeHostPaths = await resolveMappedThemes();

	warnIfAcfPluginMissing( resolvedPlugins );
	console.log(
		`[e2e] WordPress core: wp-env default (latest stable); PHP ${ E2E_WP_ENV_PHP_VERSION }`
	);

	const configPath = writeGeneratedWpEnvConfig(
		projectRoot,
		resolvedPlugins,
		mappedThemeHostPaths
	);
	writeGeneratedAfterStartPlan( projectRoot, resolvedPlugins );

	console.log( `[e2e] Wrote ${ configPath }` );
	return configPath;
}

/**
 * @param {import('./resolve-plugin.mjs').ResolvedE2ePlugin[]} resolvedPlugins
 * @return {void}
 */
function warnIfAcfPluginMissing( resolvedPlugins ) {
	const acfPlugin = resolvedPlugins.find( ( plugin ) => plugin.key === 'acf' );
	if (
		acfPlugin &&
		! acfPlugin.mountHostPath &&
		! acfPlugin.blueprintInstallUrl
	) {
		console.warn(
			'[e2e] Advanced Custom Fields Pro not configured. ' +
				'Set ACF_PATH, ACF_DOWNLOAD_URL, or plugins.local.json.'
		);
	}
}

/**
 * @param {string} projectRoot
 * @param {import('./resolve-plugin.mjs').ResolvedE2ePlugin[]} resolvedPlugins
 * @param {Record<string, string>} mappedThemeHostPaths
 * @return {string}
 */
function writeGeneratedWpEnvConfig(
	projectRoot,
	resolvedPlugins,
	mappedThemeHostPaths
) {
	const wpEnvConfig = buildWpEnvConfig( resolvedPlugins, mappedThemeHostPaths );
	const configPath = path.join( projectRoot, WP_ENV_E2E_CONFIG );
	writeFileSync(
		configPath,
		`${ JSON.stringify( wpEnvConfig, null, '\t' ) }\n`,
		'utf8'
	);
	return configPath;
}

/**
 * @param {string} projectRoot
 * @param {import('./resolve-plugin.mjs').ResolvedE2ePlugin[]} resolvedPlugins
 * @return {void}
 */
function writeGeneratedAfterStartPlan( projectRoot, resolvedPlugins ) {
	const afterStartPlanPath = path.join(
		projectRoot,
		WP_ENV_E2E_AFTER_START_PLAN
	);
	writeFileSync(
		afterStartPlanPath,
		`${ JSON.stringify(
			{
				wpCliCommands: buildAfterStartWpCliCommands( resolvedPlugins ),
				idempotentWpCliCommands: buildIdempotentAfterStartWpCliCommands(),
			},
			null,
			'\t'
		) }\n`,
		'utf8'
	);
}

const isMainModule =
	process.argv[ 1 ] &&
	path.resolve( process.argv[ 1 ] ) ===
		path.resolve( fileURLToPath( import.meta.url ) );

if ( isMainModule ) {
	await generateWpEnvE2eConfig();
}
