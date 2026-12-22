import {
	createWriteStream,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
} from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isStrictE2ePluginResolution } from '../playwright/helpers/env.js';
import { getLoadedE2eConfig, getThemeRoot } from '../playwright/helpers/config.js';

const projectRoot = getThemeRoot();
const e2eRoot = path.join( projectRoot, 'tests', 'e2e' );
const pluginsCacheRoot = path.join( projectRoot, 'artifacts', 'e2e-plugins' );
const themesCacheRoot = path.join( projectRoot, 'artifacts', 'e2e-themes' );
const localPluginsPath = path.join( e2eRoot, 'plugins.local.json' );
const localThemesPath = path.join( e2eRoot, 'themes.local.json' );

/**
 * @param {string} relativePath
 * @return {Record<string, unknown>}
 */
function loadJsonCatalog( relativePath ) {
	if ( ! relativePath ) {
		return {};
	}

	const catalogPath = path.join( projectRoot, relativePath );
	if ( ! existsSync( catalogPath ) ) {
		return {};
	}

	return JSON.parse( readFileSync( catalogPath, 'utf8' ) );
}

const pluginCatalog = loadJsonCatalog(
	getLoadedE2eConfig().pluginsCatalog || 'tests/e2e/plugins.json'
);
const themeCatalog = loadJsonCatalog( getLoadedE2eConfig().themesCatalog || '' );

const MAX_REDIRECTS = 5;
const GITHUB_USER_AGENT = `${ getLoadedE2eConfig().themeSlug }-e2e`;
const GITHUB_API_VERSION = '2022-11-28';
const TOKEN_FINGERPRINT_LENGTH = 8;
const GITHUB_RELEASE_DOWNLOAD_PATTERN =
	/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/?#]+)$/;
const PLACEHOLDER_RELEASE_FRAGMENT = 'v0.0.0-placeholder';
const isDebugLoggingEnabled = process.env.E2E_DEBUG === '1';

/**
 * @typedef {object} ResolvedE2ePlugin
 * @property {string} key Catalog key.
 * @property {string} slug Plugin directory under wp-content/plugins.
 * @property {string} displayName Human-readable name for blueprint activation.
 * @property {boolean} required When true, missing sources fail resolution.
 * @property {string | null} mountHostPath Host directory to bind-mount, if any.
 * @property {string | null} blueprintInstallUrl Remote zip URL for installPlugin step.
 * @property {string | null} activateBootstrapPath Relative to plugins dir when known.
 * @property {('main'|'subsite')[]} activateOn Sites where the plugin should be activated.
 */

/**
 * @return {Record<string, { source?: string, path?: string }>}
 */
function loadLocalPluginOverlay() {
	if ( ! existsSync( localPluginsPath ) ) {
		return {};
	}

	return JSON.parse( readFileSync( localPluginsPath, 'utf8' ) );
}

/**
 * @param {string} pluginKey
 * @param {string} displayName
 * @param {string} localPath
 * @return {never}
 */
function throwMissingLocalPath( pluginKey, displayName, localPath ) {
	throw new Error(
		`${ displayName } (${ pluginKey }) is configured as local in plugins.local.json ` +
			`but path does not exist: ${ localPath }`
	);
}

/**
 * @param {string} remoteUrl
 * @param {string} displayName
 * @return {never}
 */
function throwPlaceholderRelease( remoteUrl, displayName ) {
	throw new Error(
		`${ displayName } has no GitHub release zip yet (${ PLACEHOLDER_RELEASE_FRAGMENT }). ` +
			`Add a local path in tests/e2e/plugins.local.json or set an env path override.`
	);
}

/**
 * Zip folder names (e.g. mayflower-blocks-g4) often differ from catalog paths (mayflower-blocks/…).
 *
 * @param {string} mountHostPath
 * @param {string | null} catalogActivatePath
 * @return {string | null}
 */
function resolveWordPressPluginBootstrapPath( mountHostPath, catalogActivatePath ) {
	if ( ! mountHostPath || ! catalogActivatePath ) {
		return catalogActivatePath;
	}

	const pluginMainFile = path.basename( catalogActivatePath );
	const pluginDirectory = path.basename( mountHostPath );
	const bootstrapOnDisk = path.join( mountHostPath, pluginMainFile );

	if ( existsSync( bootstrapOnDisk ) ) {
		return `${ pluginDirectory }/${ pluginMainFile }`;
	}

	// Local checkouts may use a different bootstrap file than release zips.
	return pluginDirectory;
}

/**
 * @param {ResolvedE2ePlugin} base
 * @param {string} mountHostPath
 * @param {string | null} catalogActivatePath
 * @return {ResolvedE2ePlugin}
 */
function withMountedPlugin( base, mountHostPath, catalogActivatePath ) {
	return {
		...base,
		mountHostPath,
		activateBootstrapPath: resolveWordPressPluginBootstrapPath(
			mountHostPath,
			catalogActivatePath
		),
	};
}

/**
 * @param {Record<string, unknown>} catalogEntry
 * @return {string}
 */
function resolveCatalogRemoteUrl( catalogEntry ) {
	const remote = catalogEntry.remote;
	if ( ! remote || typeof remote !== 'object' ) {
		return '';
	}

	if ( typeof remote.url === 'string' && remote.url !== '' ) {
		return remote.url;
	}

	if ( typeof remote.urlEnv === 'string' ) {
		return process.env[ remote.urlEnv ] || '';
	}

	return '';
}

/**
 * @param {ResolvedE2ePlugin} base
 * @param {Record<string, unknown>} catalogEntry
 * @param {{ source?: string, path?: string } | undefined} localEntry
 * @return {ResolvedE2ePlugin | null}
 */
function resolveLocalPluginMount( base, catalogEntry, localEntry ) {
	if ( isStrictE2ePluginResolution() ) {
		return null;
	}

	const envPathVar =
		typeof catalogEntry.envPathVar === 'string'
			? catalogEntry.envPathVar
			: undefined;
	const envMount = resolveEnvPluginMount( base, base.key, envPathVar );
	if ( envMount ) {
		return envMount;
	}

	return resolveOverlayPluginMount( base, base.key, localEntry );
}

/**
 * @param {ResolvedE2ePlugin} base
 * @param {string} pluginKey
 * @param {string | undefined} envPathVar
 * @return {ResolvedE2ePlugin | null}
 */
function resolveEnvPluginMount( base, pluginKey, envPathVar ) {
	if ( ! envPathVar ) {
		return null;
	}

	const envPath = process.env[ envPathVar ];
	if ( ! envPath || ! existsSync( envPath ) ) {
		return null;
	}

	console.log( `[e2e] ${ pluginKey }: using ${ envPathVar }=${ envPath }` );
	return withMountedPlugin(
		base,
		path.resolve( envPath ),
		base.activateBootstrapPath
	);
}

/**
 * @param {ResolvedE2ePlugin} base
 * @param {string} pluginKey
 * @param {{ source?: string, path?: string } | undefined} localEntry
 * @return {ResolvedE2ePlugin | null}
 */
function resolveOverlayPluginMount( base, pluginKey, localEntry ) {
	if ( localEntry?.source !== 'local' || ! localEntry.path ) {
		return null;
	}

	const localPath = path.resolve( projectRoot, localEntry.path );
	if ( existsSync( localPath ) ) {
		console.log( `[e2e] ${ pluginKey }: using local ${ localPath }` );
		return withMountedPlugin( base, localPath, base.activateBootstrapPath );
	}

	if ( base.required ) {
		throwMissingLocalPath( pluginKey, base.displayName, localPath );
	}

	return null;
}

/**
 * @param {ResolvedE2ePlugin} base
 * @param {string} remoteUrl
 * @return {ResolvedE2ePlugin}
 */
function resolveBlueprintPlugin( base, remoteUrl ) {
	if ( remoteUrl ) {
		console.log( `[e2e] ${ base.key }: blueprint install from remote URL` );
		return { ...base, blueprintInstallUrl: remoteUrl };
	}

	if ( ! base.required ) {
		console.warn(
			`[e2e] ${ base.displayName } not configured (set remote URL).`
		);
		return base;
	}

	throw new Error(
		`${ base.displayName } (${ base.key }) requires a remote install URL.`
	);
}

/**
 * @param {ResolvedE2ePlugin} base
 * @param {Record<string, unknown>} catalogEntry
 * @param {string} remoteUrl
 * @return {Promise<ResolvedE2ePlugin>}
 */
async function downloadCatalogPlugin( base, catalogEntry, remoteUrl ) {
	if ( ! remoteUrl && ! base.required ) {
		console.log( `[e2e] ${ base.key }: skipped (remote URL not set)` );
		return base;
	}

	assertPluginRemoteUrl( base, remoteUrl );

	const directoryName = getCatalogDirectoryName( catalogEntry, base.slug );
	const downloadSourceLabel = getCatalogDownloadSourceLabel( catalogEntry );
	console.log(
		`[e2e] ${ base.key }: downloading plugin archive (${ downloadSourceLabel })`
	);
	const extractedRoot = await downloadAndExtractPlugin( {
		url: remoteUrl,
		directoryName,
	} );
	console.log( `[e2e] ${ base.key }: downloaded to ${ extractedRoot }` );
	return withMountedPlugin( base, extractedRoot, base.activateBootstrapPath );
}

/**
 * @param {ResolvedE2ePlugin} base
 * @param {string} remoteUrl
 * @return {void}
 */
function assertPluginRemoteUrl( base, remoteUrl ) {
	if ( ! remoteUrl ) {
		throw new Error(
			`${ base.displayName } (${ base.key }) has no remote URL configured.`
		);
	}

	if ( remoteUrl.includes( PLACEHOLDER_RELEASE_FRAGMENT ) ) {
		throwPlaceholderRelease( remoteUrl, base.displayName );
	}
}

/**
 * @param {Record<string, unknown>} catalogEntry
 * @param {string} fallbackDirectoryName
 * @return {string}
 */
function getCatalogDirectoryName( catalogEntry, fallbackDirectoryName ) {
	const remote = catalogEntry.remote;
	if ( remote && typeof remote === 'object' && remote.directoryName ) {
		return String( remote.directoryName );
	}

	return fallbackDirectoryName;
}

/**
 * @param {Record<string, unknown>} catalogEntry
 * @return {string}
 */
function getCatalogDownloadSourceLabel( catalogEntry ) {
	const remote = catalogEntry.remote;
	if ( remote && typeof remote === 'object' && remote.urlEnv ) {
		return String( remote.urlEnv );
	}

	return 'release URL';
}

/**
 * @param {string} pluginKey
 * @param {Record<string, unknown>} catalogEntry
 * @param {{ source?: string, path?: string } | undefined} localEntry
 * @return {Promise<ResolvedE2ePlugin>}
 */
async function resolveCatalogEntry( pluginKey, catalogEntry, localEntry ) {
	const base = createResolvedPluginBase( pluginKey, catalogEntry );
	const localMount = resolveLocalPluginMount( base, catalogEntry, localEntry );
	if ( localMount ) {
		return localMount;
	}

	const remoteUrl = resolveCatalogRemoteUrl( catalogEntry );
	if ( catalogEntry.blueprintInstallOnly ) {
		return resolveBlueprintPlugin( base, remoteUrl );
	}

	return downloadCatalogPlugin( base, catalogEntry, remoteUrl );
}

/**
 * @param {string} pluginKey
 * @param {Record<string, unknown>} catalogEntry
 * @return {ResolvedE2ePlugin}
 */
function createResolvedPluginBase( pluginKey, catalogEntry ) {
	return {
		key: pluginKey,
		slug: catalogEntry.slug,
		displayName: catalogEntry.displayName,
		required: catalogEntry.required !== false,
		mountHostPath: null,
		blueprintInstallUrl: null,
		activateBootstrapPath: catalogEntry.activate ?? null,
		activateOn: catalogEntry.activateOn || [ 'subsite' ],
	};
}

/**
 * Resolve all e2e plugins from catalog + optional local overlay.
 *
 * @return {Promise<ResolvedE2ePlugin[]>}
 */
export async function resolveE2ePlugins() {
	const localOverlay = isStrictE2ePluginResolution()
		? {}
		: loadLocalPluginOverlay();

	if ( isStrictE2ePluginResolution() ) {
		console.log(
			'[e2e] Strict plugin resolution: ignoring plugins.local.json and env path overrides.'
		);
	}
	const resolved = [];

	for ( const pluginKey of Object.keys( pluginCatalog ) ) {
		const catalogEntry = pluginCatalog[ pluginKey ];
		resolved.push(
			await resolveCatalogEntry(
				pluginKey,
				catalogEntry,
				localOverlay[ pluginKey ]
			)
		);
	}

	return resolved;
}

/**
 * @return {Record<string, { source?: string, path?: string }>}
 */
function loadLocalThemeOverlay() {
	if ( ! existsSync( localThemesPath ) ) {
		return {};
	}

	return JSON.parse( readFileSync( localThemesPath, 'utf8' ) );
}

/**
 * @param {{ url: string, directoryName: string }} release
 * @return {Promise<string>}
 */
async function downloadAndExtractTheme( release ) {
	const extractParent = path.join( themesCacheRoot, release.directoryName );
	const zipPath = path.join( extractParent, 'theme.zip' );

	mkdirSync( extractParent, { recursive: true } );
	await downloadFile( release.url, zipPath );
	assertDownloadedZip( zipPath, release.url );
	extractZip( zipPath, extractParent );
	rmSync( zipPath, { force: true } );

	return findPluginRootDirectory( extractParent );
}

/**
 * Resolve extra mapped theme directories from the theme catalog.
 *
 * @return {Promise<Record<string, string>>} wp-env mapping key to host path.
 */
export async function resolveMappedThemes() {
	/** @type {Record<string, string>} */
	const mappings = {};

	for ( const themeKey of Object.keys( themeCatalog ) ) {
		const catalogEntry = themeCatalog[ themeKey ];
		const hostPath = await resolveCatalogTheme( themeKey, catalogEntry );
		mappings[ `wp-content/themes/${ catalogEntry.slug }` ] = hostPath;
	}

	return mappings;
}

/**
 * @param {string} themeKey
 * @param {Record<string, unknown>} catalogEntry
 * @return {string | null}
 */
function resolveLocalThemeMount( themeKey, catalogEntry ) {
	if ( isStrictE2ePluginResolution() ) {
		return null;
	}

	const envMount = resolveEnvThemeMount( themeKey, catalogEntry );
	if ( envMount ) {
		return envMount;
	}

	const overlayMount = resolveOverlayThemeMount( themeKey, catalogEntry );
	if ( overlayMount ) {
		return overlayMount;
	}

	return resolveSiblingThemeMount( themeKey, catalogEntry );
}

/**
 * @param {string} themeKey
 * @param {Record<string, unknown>} catalogEntry
 * @return {string | null}
 */
function resolveEnvThemeMount( themeKey, catalogEntry ) {
	const envPathVar = catalogEntry.envPathVar;
	if ( typeof envPathVar !== 'string' ) {
		return null;
	}

	const envPath = process.env[ envPathVar ];
	if ( ! envPath || ! existsSync( envPath ) ) {
		return null;
	}

	const resolvedPath = path.resolve( envPath );
	console.log( `[e2e] ${ themeKey }: using ${ envPathVar }=${ resolvedPath }` );
	return resolvedPath;
}

/**
 * @param {string} themeKey
 * @param {Record<string, unknown>} catalogEntry
 * @return {string | null}
 */
function resolveOverlayThemeMount( themeKey, catalogEntry ) {
	const localEntry = loadLocalThemeOverlay()[ themeKey ];
	if ( localEntry?.source !== 'local' || ! localEntry.path ) {
		return null;
	}

	const localPath = path.resolve( projectRoot, localEntry.path );
	if ( existsSync( localPath ) ) {
		console.log( `[e2e] ${ themeKey }: using local ${ localPath }` );
		return localPath;
	}

	if ( catalogEntry.required !== false ) {
		throwMissingLocalPath(
			themeKey,
			String( catalogEntry.displayName ),
			localPath
		);
	}

	return null;
}

/**
 * @param {string} themeKey
 * @param {Record<string, unknown>} catalogEntry
 * @return {string | null}
 */
function resolveSiblingThemeMount( themeKey, catalogEntry ) {
	const siblingDefault = path.resolve( projectRoot, `../${ catalogEntry.slug }` );
	if ( ! existsSync( siblingDefault ) ) {
		return null;
	}

	console.log( `[e2e] ${ themeKey }: using sibling checkout ${ siblingDefault }` );
	return siblingDefault;
}

/**
 * @param {string} themeKey
 * @param {Record<string, unknown>} catalogEntry
 * @return {Promise<string>}
 */
async function downloadCatalogTheme( themeKey, catalogEntry ) {
	const displayName = String( catalogEntry.displayName );
	const remoteUrl = resolveCatalogRemoteUrl( catalogEntry );
	if ( ! remoteUrl ) {
		throw new Error(
			`${ displayName } (${ themeKey }) has no release URL in tests/e2e/themes.json.`
		);
	}

	if ( remoteUrl.includes( PLACEHOLDER_RELEASE_FRAGMENT ) ) {
		throwPlaceholderRelease( remoteUrl, displayName );
	}

	const directoryName = getCatalogDirectoryName(
		catalogEntry,
		String( catalogEntry.slug )
	);
	console.log( `[e2e] ${ themeKey }: downloading theme archive (release URL)` );
	const extractedRoot = await downloadAndExtractTheme( {
		url: remoteUrl,
		directoryName,
	} );
	console.log( `[e2e] ${ themeKey }: downloaded to ${ extractedRoot }` );
	return extractedRoot;
}

/**
 * Resolve one catalog theme directory for mount + activate.
 *
 * @param {string} themeKey
 * @param {Record<string, unknown>} catalogEntry
 * @return {Promise<string>}
 */
async function resolveCatalogTheme( themeKey, catalogEntry ) {
	if ( ! catalogEntry ) {
		throw new Error( `Theme ${ themeKey } is missing from the theme catalog.` );
	}

	if ( isStrictE2ePluginResolution() ) {
		console.log(
			'[e2e] Strict theme resolution: using catalog release zip (ignoring themes.local.json and env path overrides).'
		);
	}

	const localMount = resolveLocalThemeMount( themeKey, catalogEntry );
	if ( localMount ) {
		return localMount;
	}

	return downloadCatalogTheme( themeKey, catalogEntry );
}

/**
 * @param {string} zipPath
 * @param {string} sourceUrl
 * @return {void}
 */
function assertDownloadedZip( zipPath, sourceUrl ) {
	const zipBytes = readFileSync( zipPath );
	const isZipArchive =
		zipBytes.length >= 4 &&
		zipBytes[ 0 ] === 0x50 &&
		zipBytes[ 1 ] === 0x4b;

	if ( isZipArchive ) {
		return;
	}

	const sizeInBytes = statSync( zipPath ).size;
	throw new Error(
		`Download from ${ maskSecretUrl( sourceUrl ) } did not return a zip file ` +
			`(${ sizeInBytes } bytes). Check the URL or license key in ACF_DOWNLOAD_URL.`
	);
}

/**
 * @param {string} url
 * @return {string}
 */
function maskSecretUrl( url ) {
	if ( url.length <= 24 ) {
		return '(configured URL)';
	}

	return `${ url.slice( 0, 20 ) }…`;
}

/**
 * @param {{ url: string, directoryName: string }} release
 * @return {Promise<string>}
 */
async function downloadAndExtractPlugin( release ) {
	const extractParent = path.join( pluginsCacheRoot, release.directoryName );
	const zipPath = path.join( extractParent, 'plugin.zip' );

	mkdirSync( extractParent, { recursive: true } );
	await downloadFile( release.url, zipPath );
	assertDownloadedZip( zipPath, release.url );
	extractZip( zipPath, extractParent );
	rmSync( zipPath, { force: true } );

	return findPluginRootDirectory( extractParent );
}

/**
 * @return {string}
 */
function getGitHubToken() {
	return normalizeGitHubToken( process.env.GITHUB_PAT || process.env.GITHUB_TOKEN || '' );
}

/**
 * @param {string} rawToken
 * @return {string}
 */
function normalizeGitHubToken( rawToken ) {
	let token = rawToken.trim();
	if ( isWrappedInQuotes( token ) ) {
		token = token.slice( 1, -1 ).trim();
	}

	return token.replace( /^(Bearer|token)\s+/i, '' ).trim();
}

/**
 * @param {string} token
 * @return {boolean}
 */
function isWrappedInQuotes( token ) {
	const quote = token.charAt( 0 );
	return ( quote === '"' || quote === "'" ) && token.endsWith( quote ) && token.length > 1;
}

/**
 * @param {string} token
 * @return {string}
 */
function describeGitHubToken( token ) {
	if ( ! token ) {
		return 'missing';
	}

	if ( token.startsWith( '$(' ) ) {
		return 'set to an unexpanded $(variable)';
	}

	const fingerprint = createHash( 'sha256' ).update( token ).digest( 'hex' ).slice( 0, TOKEN_FINGERPRINT_LENGTH );
	return `present (${ githubTokenKind( token ) }, ${ token.length } characters, sha256 ${ fingerprint })`;
}

/**
 * @param {string} token
 * @return {string}
 */
function githubTokenKind( token ) {
	if ( token.startsWith( 'github_pat_' ) ) {
		return 'fine-grained';
	}

	if ( token.startsWith( 'ghp_' ) ) {
		return 'classic';
	}

	return 'unrecognized format';
}

/**
 * Fine-grained PATs get 404 from github.com/.../releases/download even with Contents read.
 * The releases API accepts the same token.
 *
 * @param {string} releaseDownloadUrl
 * @return {{ owner: string, repo: string, tag: string, filename: string } | null}
 */
function parseGitHubReleaseDownloadUrl( releaseDownloadUrl ) {
	const match = releaseDownloadUrl.match( GITHUB_RELEASE_DOWNLOAD_PATTERN );
	if ( ! match ) {
		return null;
	}

	return {
		owner: match[ 1 ],
		repo: match[ 2 ],
		tag: decodeURIComponent( match[ 3 ] ),
		filename: decodeURIComponent( match[ 4 ] ),
	};
}

/**
 * @param {string} token
 * @param {string} accept
 * @return {Record<string, string>}
 */
function githubApiHeaders( token, accept ) {
	return {
		Accept: accept,
		Authorization: `Bearer ${ token }`,
		'User-Agent': GITHUB_USER_AGENT,
		'X-GitHub-Api-Version': GITHUB_API_VERSION,
	};
}

/**
 * @param {{ owner: string, repo: string, tag: string, filename: string }} parsed
 * @param {string} token
 * @return {Promise<string>} API URL for the release asset bytes.
 */
async function resolveGitHubReleaseAssetUrl( parsed, token ) {
	const releaseApiUrl =
		`https://api.github.com/repos/${ parsed.owner }/${ parsed.repo }` +
		`/releases/tags/${ encodeURIComponent( parsed.tag ) }`;
	const releaseResponse = await fetch( releaseApiUrl, {
		headers: githubApiHeaders( token, 'application/vnd.github+json' ),
	} );

	if ( ! releaseResponse.ok ) {
		const body = await releaseResponse.json().catch( () => ( {} ) );
		throw new Error( githubApiErrorMessage( releaseResponse.status, parsed, token, body.message ) );
	}

	const release = await releaseResponse.json();
	const asset = ( release.assets || [] ).find( ( item ) => item.name === parsed.filename );
	if ( ! asset?.url ) {
		const available = ( release.assets || [] ).map( ( item ) => item.name ).join( ', ' ) || 'none';
		throw new Error(
			`Release ${ parsed.tag } on ${ parsed.owner }/${ parsed.repo } has no asset ` +
				`"${ parsed.filename }". Available: ${ available }`
		);
	}

	return asset.url;
}

/**
 * @param {number} statusCode
 * @param {{ owner: string, repo: string, tag: string }} parsed
 * @param {string} token
 * @param {string | undefined} githubMessage
 * @return {string}
 */
function githubApiErrorMessage( statusCode, parsed, token, githubMessage ) {
	const target = `${ parsed.owner }/${ parsed.repo } tag ${ parsed.tag }`;
	const detail = githubMessage || 'request failed';

	if ( statusCode === 401 ) {
		return (
			`GitHub API 401 for ${ target }: ${ detail }. ${ describeGitHubToken( token ) }. ` +
			'401 means this token string is invalid, expired, or revoked. ' +
			'Replace the CI pipeline GITHUB_PAT secret with the raw token only.'
		);
	}

	return (
		`GitHub API ${ statusCode } for ${ target }: ${ detail }. ${ describeGitHubToken( token ) }. ` +
		'Confirm the token can read this repo. If the org uses SAML SSO, authorize it for BellevueCollege.'
	);
}

/**
 * @param {string} hostname
 * @return {boolean}
 */
function shouldSendGitHubAuth( hostname ) {
	return hostname === 'github.com' || hostname === 'api.github.com';
}

/**
 * @param {string} url
 * @param {string} destinationPath
 */
async function downloadFile( url, destinationPath ) {
	const token = getGitHubToken();
	const parsedRelease = parseGitHubReleaseDownloadUrl( url );

	if ( ! parsedRelease ) {
		await saveDownloadToFile( url, destinationPath, '', url );
		return;
	}

	if ( isDebugLoggingEnabled ) {
		console.log( `[e2e] GitHub token for ${ parsedRelease.repo }: ${ describeGitHubToken( token ) }` );
	}

	try {
		await saveDownloadToFile( url, destinationPath, '', url );
		return;
	} catch ( error ) {
		if ( error.statusCode !== 404 || ! token ) {
			throw error;
		}
		if ( isDebugLoggingEnabled ) {
			console.log( `[e2e] ${ parsedRelease.repo }: public download returned 404; retrying with GitHub API` );
		}
	}

	const assetUrl = await resolveGitHubReleaseAssetUrl( parsedRelease, token );
	await saveDownloadToFile( assetUrl, destinationPath, token, url );
}

/**
 * @param {string} startUrl
 * @param {string} destinationPath
 * @param {string} token
 * @param {string} originalUrl
 */
async function saveDownloadToFile( startUrl, destinationPath, token, originalUrl ) {
	let currentUrl = startUrl;
	let redirectCount = 0;

	while ( redirectCount <= MAX_REDIRECTS ) {
		const response = await fetchReleaseBytes( currentUrl, token );

		if ( response.status >= 300 && response.status < 400 ) {
			currentUrl = nextRedirectUrl( response, currentUrl );
			redirectCount += 1;
			continue;
		}

		if ( ! response.ok ) {
			throwDownloadFailed( originalUrl, response, token );
		}

		await pipeline( response.body, createWriteStream( destinationPath ) );
		return;
	}

	throw new Error( `Too many redirects while downloading ${ originalUrl }` );
}

/**
 * @param {string} currentUrl
 * @param {string} token
 * @return {Promise<Response>}
 */
function fetchReleaseBytes( currentUrl, token ) {
	const requestUrl = new URL( currentUrl );
	const headers = {
		Accept: 'application/octet-stream',
		'User-Agent': GITHUB_USER_AGENT,
	};

	if ( token && shouldSendGitHubAuth( requestUrl.host ) ) {
		headers.Authorization = `Bearer ${ token }`;
		headers[ 'X-GitHub-Api-Version' ] = GITHUB_API_VERSION;
	}

	return fetch( currentUrl, { headers, redirect: 'manual' } );
}

/**
 * @param {Response} response
 * @param {string} currentUrl
 * @return {string}
 */
function nextRedirectUrl( response, currentUrl ) {
	const location = response.headers.get( 'location' );
	if ( ! location ) {
		throw new Error( `Redirect without location header for ${ currentUrl }` );
	}

	return new URL( location, currentUrl ).href;
}

/**
 * @param {string} originalUrl
 * @param {Response} response
 * @param {string} token
 * @return {never}
 */
function throwDownloadFailed( originalUrl, response, token ) {
	const tokenNote = token
		? describeGitHubToken( token )
		: 'GITHUB_PAT is not set in this job.';
	const error = new Error(
		`Failed to download ${ originalUrl }: ${ response.status } ${ response.statusText }. ${ tokenNote }`
	);
	error.statusCode = response.status;
	throw error;
}

/**
 * @param {string} zipPath
 * @param {string} destinationDirectory
 */
function extractZip( zipPath, destinationDirectory ) {
	if ( process.platform === 'win32' ) {
		const escapedZipPath = zipPath.replace( /'/g, "''" );
		const escapedDestination = destinationDirectory.replace( /'/g, "''" );
		const command =
			'powershell.exe -NoProfile -Command ' +
			`"Expand-Archive -Path '${ escapedZipPath }' ` +
			`-DestinationPath '${ escapedDestination }' -Force"`;
		execSync( command, { stdio: 'inherit' } );
		return;
	}

	execSync( `unzip -o -q "${ zipPath }" -d "${ destinationDirectory }"`, {
		stdio: 'inherit',
	} );
}

/**
 * @param {string} extractDirectory
 * @return {string}
 */
function findPluginRootDirectory( extractDirectory ) {
	const entries = readdirSync( extractDirectory, { withFileTypes: true } );
	const hasTopLevelPhp = entries.some(
		( entry ) => entry.isFile() && entry.name.endsWith( '.php' )
	);

	if ( hasTopLevelPhp ) {
		return extractDirectory;
	}

	const directories = entries.filter( ( entry ) => entry.isDirectory() );
	if ( directories.length === 1 ) {
		return path.join( extractDirectory, directories[ 0 ].name );
	}

	return extractDirectory;
}
