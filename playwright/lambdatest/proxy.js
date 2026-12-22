import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { getE2ePort, getMainSiteBaseUrl } from '../helpers/env.js';
import { getLoadedE2eConfig } from '../helpers/config.js';
import { getLambdaTestPlaygroundBaseUrl } from './connection.js';

const LAMBDATEST_TUNNEL_HOST_ALIAS = 'host.docker.internal';

const THEME_FAVICON_PATH = String(
	getLoadedE2eConfig().faviconPath ||
		`/wp-content/themes/${ getLoadedE2eConfig().themeSlug }/assets/favicons/favicon.ico`
);

const REQUEST_HEADER_SKIP = new Set( [ 'host', 'content-length', 'connection' ] );
const RESPONSE_HEADER_SKIP = new Set( [
	'transfer-encoding',
	'content-length',
	'connection',
] );

/**
 * Match wp-env HTTP(S) on the e2e port (subsite root and nested paths).
 *
 * Glob patterns like `${ subsiteBase }/**` miss the subsite front URL when the
 * base already ends with `/`, and the tunnel then serves `dial tcp [::1]:8889`.
 *
 * @param {string} url
 * @return {boolean}
 */
function shouldProxyE2eRequest( url ) {
	try {
		const parsed = new URL( url );
		const port = String( getE2ePort() );
		// WordPress / Playwright can emit `http://[::1]:${ port }/...`, which bypasses
		// the proxy and surfaces as `dial tcp [::1]:${ port }: connect: connection refused`.
		const hostMatches =
			parsed.hostname === '127.0.0.1' ||
			parsed.hostname === 'localhost' ||
			parsed.hostname === '[::1]' ||
			parsed.hostname === '::1' ||
			parsed.hostname === LAMBDATEST_TUNNEL_HOST_ALIAS;

		return hostMatches && parsed.port === port;
	} catch {
		return false;
	}
}

/**
 * Proxy LambdaTest browser requests to wp-env on the host loopback address.
 *
 * The tunnel often fails to reach host.docker.internal reliably; local HTTP works.
 *
 * @param {import('@playwright/test').Page | import('@playwright/test').BrowserContext} routingTarget
 * @return {Promise<void>}
 */
export async function installLambdaTestTunnelProxy( routingTarget ) {
	const tunnelOrigin = getLambdaTestPlaygroundBaseUrl();

	await routingTarget.route( shouldProxyE2eRequest, ( route ) =>
		fulfillFromHostWordPress( route, tunnelOrigin )
	);
}

/**
 * @param {import('@playwright/test').Route} route
 * @param {string} tunnelOrigin
 * @return {Promise<void>}
 */
async function fulfillFromHostWordPress( route, tunnelOrigin ) {
	try {
		await fulfillProxiedWordPressResponse( route, tunnelOrigin );
	} catch {
		await route.abort();
	}
}

/**
 * @param {import('@playwright/test').Route} route
 * @param {string} tunnelOrigin
 * @return {Promise<void>}
 */
async function fulfillProxiedWordPressResponse( route, tunnelOrigin ) {
	const request = route.request();
	const target = new URL( request.url() );
	const tunnelHost = new URL( tunnelOrigin ).host;
	const upstream = await requestHostWordPressWithRetry( {
		method: request.method(),
		path: buildUpstreamRequestPath( target ),
		headers: buildUpstreamHeaders( request.headers(), tunnelHost ),
		body: request.postDataBuffer(),
	} );

	if ( await fulfillTaxonomyPrefetchStubIfNeeded( route, target, upstream.status ) ) {
		return;
	}

	const responseHeaders = rewriteProxiedResponseHeaders(
		upstream.headers,
		tunnelOrigin
	);
	await route.fulfill( {
		status: upstream.status,
		headers: responseHeaders,
		body: rewriteProxiedResponseBody( upstream.body, responseHeaders ),
	} );
}

/**
 * @param {URL} target
 * @return {string}
 */
function buildUpstreamRequestPath( target ) {
	const faviconUpstreamPath = resolveFaviconUpstreamPath( target.pathname );
	if ( faviconUpstreamPath ) {
		return `${ faviconUpstreamPath }${ target.search }`;
	}

	return `${ target.pathname }${ target.search }`;
}

/**
 * @param {import('@playwright/test').Route} route
 * @param {URL} target
 * @param {number} status
 * @return {Promise<boolean>}
 */
async function fulfillTaxonomyPrefetchStubIfNeeded( route, target, status ) {
	if ( status !== 403 || ! isEditorTaxonomyPrefetchRequest( target ) ) {
		return false;
	}

	const slug = target.pathname.split( '/' ).pop() ?? 'category';
	await route.fulfill( {
		status: 200,
		contentType: 'application/json; charset=UTF-8',
		body: buildTaxonomyPrefetchStub( slug ),
	} );
	return true;
}

/**
 * @param {URL} target
 * @return {boolean}
 */
function isEditorTaxonomyPrefetchRequest( target ) {
	return (
		target.pathname.includes( '/wp-json/wp/v2/taxonomies/' ) &&
		target.searchParams.get( 'context' ) === 'edit'
	);
}

/**
 * @param {string} slug
 * @return {string}
 */
function buildTaxonomyPrefetchStub( slug ) {
	return JSON.stringify( {
		slug,
		name: slug,
		rest_base: slug,
		types: [ 'post' ],
		visibility: { show_ui: true },
	} );
}

/**
 * @param {string} value
 * @return {string}
 */
function rewriteLoopbackHostsInText( value ) {
	const port = String( getE2ePort() );
	const tunnelRoot = `http://${ LAMBDATEST_TUNNEL_HOST_ALIAS }:${ port }`;

	return value
		.replaceAll( `http://127.0.0.1:${ port }`, tunnelRoot )
		.replaceAll( `http://localhost:${ port }`, tunnelRoot )
		.replaceAll( `http://[::1]:${ port }`, tunnelRoot )
		.replaceAll( `http://::1:${ port }`, tunnelRoot )
		.replaceAll( `127.0.0.1%3A${ port }`, `${ LAMBDATEST_TUNNEL_HOST_ALIAS }%3A${ port }` )
		.replaceAll( `localhost%3A${ port }`, `${ LAMBDATEST_TUNNEL_HOST_ALIAS }%3A${ port }` )
		.replaceAll( `%5B%3A%3A1%5D%3A${ port }`, `${ LAMBDATEST_TUNNEL_HOST_ALIAS }%3A${ port }` );
}

/**
 * @param {Buffer} body
 * @param {Record<string, string>} headers
 * @return {Buffer}
 */
function rewriteProxiedResponseBody( body, headers ) {
	const contentType = getHeaderValue( headers, 'content-type' );
	if ( ! shouldRewriteResponseBody( contentType ) ) {
		return body;
	}

	if ( getHeaderValue( headers, 'content-encoding' ) ) {
		return body;
	}

	return Buffer.from( rewriteLoopbackHostsInText( body.toString( 'utf8' ) ), 'utf8' );
}

/**
 * @param {string | undefined} contentType
 * @return {boolean}
 */
function shouldRewriteResponseBody( contentType ) {
	if ( ! contentType ) {
		return false;
	}

	const normalized = contentType.toLowerCase();

	return (
		normalized.includes( 'text/html' ) ||
		normalized.includes( 'application/json' ) ||
		normalized.includes( 'javascript' ) ||
		normalized.includes( 'text/css' ) ||
		normalized.includes( 'application/xml' ) ||
		normalized.includes( 'text/xml' )
	);
}

/**
 * @param {Record<string, string>} headers
 * @param {string} name
 * @return {string}
 */
function getHeaderValue( headers, name ) {
	const direct = headers[ name ];
	if ( typeof direct === 'string' ) {
		return direct;
	}

	const match = Object.entries( headers ).find(
		( [ headerName ] ) => headerName.toLowerCase() === name
	);

	return match ? match[ 1 ] : '';
}

/**
 * @param {Record<string, string>} headers
 * @param {string} tunnelOrigin
 * @return {Record<string, string>}
 */
function rewriteProxiedResponseHeaders( headers, tunnelOrigin ) {
	const rewritten = { ...headers };

	for ( const [ name, value ] of Object.entries( rewritten ) ) {
		if ( typeof value !== 'string' ) {
			continue;
		}

		const nextValue = rewriteLoopbackHostsInText( value );
		if ( nextValue !== value ) {
			rewritten[ name ] = nextValue;
		}
	}

	return rewritten;
}

/**
 * @param {Record<string, string>} incoming
 * @param {string} tunnelHost
 * @return {Record<string, string>}
 */
function buildUpstreamHeaders( incoming, tunnelHost ) {
	const upstreamHost = new URL( getMainSiteBaseUrl() ).host;

	/** @type {Record<string, string>} */
	const headers = {
		host: upstreamHost,
		'x-e2e-public-origin': tunnelHost,
	};

	for ( const [ name, value ] of Object.entries( incoming ) ) {
		if ( REQUEST_HEADER_SKIP.has( name.toLowerCase() ) ) {
			continue;
		}
		headers[ name ] = value;
	}

	return headers;
}

/**
 * Browsers request /favicon.ico at the site root; map to the theme asset.
 *
 * @param {string} pathname
 * @return {string | null}
 */
function resolveFaviconUpstreamPath( pathname ) {
	if ( ! pathname.endsWith( '/favicon.ico' ) ) {
		return null;
	}

	if ( pathname === '/favicon.ico' ) {
		return THEME_FAVICON_PATH;
	}

	return null;
}

const UPSTREAM_RETRYABLE_STATUSES = new Set( [ 502, 503, 504 ] );
const UPSTREAM_MAX_ATTEMPTS = 4;
const UPSTREAM_RETRY_DELAY_MS = 400;

/**
 * @param {{ method: string, path: string, headers: Record<string, string>, body: Buffer | null }} request
 * @return {Promise<{ status: number, headers: Record<string, string>, body: Buffer }>}
 */
async function requestHostWordPressWithRetry( request ) {
	let lastResponse = await requestHostWordPress( request );

	for (
		let attempt = 1;
		attempt < UPSTREAM_MAX_ATTEMPTS &&
		UPSTREAM_RETRYABLE_STATUSES.has( lastResponse.status );
		attempt++
	) {
		await delay( UPSTREAM_RETRY_DELAY_MS * attempt );
		lastResponse = await requestHostWordPress( request );
	}

	return lastResponse;
}

/**
 * @param {{ method: string, path: string, headers: Record<string, string>, body: Buffer | null }} request
 * @return {Promise<{ status: number, headers: Record<string, string>, body: Buffer }>}
 */
function requestHostWordPress( request ) {
	return new Promise( ( resolve, reject ) => {
		const upstream = http.request(
			buildHostWordPressRequestOptions( request ),
			( response ) => collectHostWordPressResponse( response, resolve )
		);

		upstream.on( 'error', reject );
		writeHostWordPressRequestBody( upstream, request );
		upstream.end();
	} );
}

/**
 * @param {{ method: string, path: string, headers: Record<string, string> }} request
 * @return {import('node:http').RequestOptions}
 */
function buildHostWordPressRequestOptions( request ) {
	return {
		host: '127.0.0.1',
		port: getE2ePort(),
		path: request.path,
		method: request.method,
		headers: request.headers,
		family: 4,
	};
}

/**
 * @param {import('node:http').IncomingMessage} response
 * @param {(value: { status: number, headers: Record<string, string>, body: Buffer }) => void} resolve
 * @return {void}
 */
function collectHostWordPressResponse( response, resolve ) {
	const chunks = [];
	response.on( 'data', ( chunk ) => chunks.push( chunk ) );
	response.on( 'end', () => {
		resolve( {
			status: response.statusCode || 500,
			headers: toFulfillHeaders( response.headers ),
			body: Buffer.concat( chunks ),
		} );
	} );
}

/**
 * @param {import('node:http').ClientRequest} upstream
 * @param {{ method: string, body: Buffer | null }} request
 * @return {void}
 */
function writeHostWordPressRequestBody( upstream, request ) {
	if ( request.body && request.method !== 'GET' && request.method !== 'HEAD' ) {
		upstream.write( request.body );
	}
}

/**
 * @param {import('node:http').IncomingHttpHeaders} rawHeaders
 * @return {Record<string, string>}
 */
function toFulfillHeaders( rawHeaders ) {
	/** @type {Record<string, string>} */
	const headers = {};

	for ( const [ name, value ] of Object.entries( rawHeaders ) ) {
		if ( value === undefined || RESPONSE_HEADER_SKIP.has( name.toLowerCase() ) ) {
			continue;
		}

		const separator = name.toLowerCase() === 'set-cookie' ? '\n' : ', ';
		headers[ name ] = Array.isArray( value ) ? value.join( separator ) : value;
	}

	return headers;
}
