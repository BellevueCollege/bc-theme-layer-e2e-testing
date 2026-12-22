import { getHostE2eBaseUrl, getMainSiteBaseUrl } from './env.js';
import {
	getLambdaTestPlaygroundBaseUrl,
	isLambdaTestRun,
} from '../lambdatest/connection.js';

/**
 * @param {string} url
 * @param {string} fromOrigin
 * @param {string} toOrigin
 * @return {string}
 */
function replaceUrlOrigin( url, fromOrigin, toOrigin ) {
	if ( ! url.startsWith( fromOrigin ) ) {
		return url;
	}

	return `${ toOrigin }${ url.slice( fromOrigin.length ) }`;
}

/**
 * Rewrite loopback permalinks from WP-CLI seeds for LambdaTest navigation.
 *
 * @param {string} url Absolute URL from a seed script or publish panel.
 * @return {string}
 */
export function normalizeE2eUrlForPlaywright( url ) {
	if ( ! isLambdaTestRun() || ! url ) {
		return url;
	}

	let normalized = url;
	for ( const [ fromOrigin, toOrigin ] of getLambdaTestOriginReplacements() ) {
		normalized = replaceUrlOrigin( normalized, fromOrigin, toOrigin );
	}

	return normalized.replace( /([^:]\/)\/+/g, '$1' );
}

/**
 * @return {Array<[string, string]>}
 */
function getLambdaTestOriginReplacements() {
	const tunnelSubsite = getLambdaTestPlaygroundBaseUrl().replace( /\/$/, '' );
	const loopbackSubsite = getHostE2eBaseUrl();
	const loopbackOrigin = getMainSiteBaseUrl();

	return [
		[ loopbackSubsite, tunnelSubsite ],
		[ loopbackSubsite.replace( '127.0.0.1', 'localhost' ), tunnelSubsite ],
		[ loopbackOrigin, new URL( tunnelSubsite ).origin ],
		[
			loopbackOrigin.replace( '127.0.0.1', 'localhost' ),
			new URL( tunnelSubsite ).origin,
		],
	];
}
