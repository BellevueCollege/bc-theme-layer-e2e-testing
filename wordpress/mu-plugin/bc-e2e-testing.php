<?php
/**
 * Shared e2e mu-plugin transport: admin bar, LambdaTest URL rewrite, canonical skip.
 *
 * @package BcThemeLayerE2eTesting
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once WP_CONTENT_DIR . '/bc-e2e-library/php/bootstrap.php';

/** Must match the shared runner port. */
const BC_E2E_WP_PORT = 8889;

add_filter( 'show_admin_bar', '__return_false' );

/**
 * Request origin host:port (no path) for loopback vs LambdaTest tunnel.
 *
 * @return string
 */
function bc_e2e_request_origin(): string {
	$port = BC_E2E_WP_PORT;

	if ( isset( $_SERVER['HTTP_X_E2E_PUBLIC_ORIGIN'] ) ) {
		$public_origin = trim( (string) $_SERVER['HTTP_X_E2E_PUBLIC_ORIGIN'] );
		if ( $public_origin !== '' ) {
			return $public_origin;
		}
	}

	$host_header = isset( $_SERVER['HTTP_HOST'] ) ? (string) $_SERVER['HTTP_HOST'] : '';
	$host_only   = preg_replace( '/:\d+$/', '', $host_header );

	if ( $host_only === 'host.docker.internal' || $host_only === 'host.containers.internal' ) {
		return $host_only . ':' . $port;
	}

	return '127.0.0.1:' . $port;
}

/**
 * Rewrite loopback host/port in a URL while preserving path and query.
 *
 * @param mixed $url Generated URL.
 * @return mixed
 */
function bc_e2e_rewrite_tunnel_url( mixed $url ): mixed {
	if ( ! is_string( $url ) || $url === '' ) {
		return $url;
	}

	$target_origin = bc_e2e_request_origin();
	$port          = (string) BC_E2E_WP_PORT;
	$loopback      = '127.0.0.1:' . $port;
	$localhost     = 'localhost:' . $port;

	if ( $target_origin === $loopback ) {
		return str_replace(
			array( 'http://' . $localhost, 'https://' . $localhost ),
			array( 'http://' . $loopback, 'https://' . $loopback ),
			$url
		);
	}

	$replacements = array(
		'http://' . $loopback   => 'http://' . $target_origin,
		'https://' . $loopback  => 'https://' . $target_origin,
		'http://' . $localhost  => 'http://' . $target_origin,
		'https://' . $localhost => 'https://' . $target_origin,
	);

	return str_replace( array_keys( $replacements ), array_values( $replacements ), $url );
}

add_filter( 'site_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'home_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'network_site_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'option_siteurl', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'option_home', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'wp_redirect', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'login_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'plugins_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'content_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'includes_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'admin_url', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'script_loader_src', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'style_loader_src', 'bc_e2e_rewrite_tunnel_url', 1 );
add_filter( 'wp_get_attachment_url', 'bc_e2e_rewrite_tunnel_url', 1 );

/**
 * @param array<int, array<string, mixed>> $sources Image sources.
 * @return array<int, array<string, mixed>>
 */
function bc_e2e_rewrite_image_srcset( mixed $sources ): mixed {
	if ( ! is_array( $sources ) ) {
		return $sources;
	}

	foreach ( $sources as $width => $source ) {
		if ( isset( $source['url'] ) && is_string( $source['url'] ) ) {
			$sources[ $width ]['url'] = bc_e2e_rewrite_tunnel_url( $source['url'] );
		}
	}

	return $sources;
}

add_filter( 'wp_calculate_image_srcset', 'bc_e2e_rewrite_image_srcset', 1 );

/**
 * @param string|false $redirect_url Canonical redirect target.
 * @return string|false
 */
function bc_e2e_skip_canonical_redirect_for_tunnel( string|false $redirect_url ): string|false {
	if (
		isset( $_SERVER['HTTP_X_E2E_PUBLIC_ORIGIN'] ) &&
		trim( (string) $_SERVER['HTTP_X_E2E_PUBLIC_ORIGIN'] ) !== ''
	) {
		return false;
	}

	return $redirect_url;
}

add_filter( 'redirect_canonical', 'bc_e2e_skip_canonical_redirect_for_tunnel', 1 );

add_action(
	'admin_init',
	static function () {
		remove_action( 'admin_enqueue_scripts', 'wp_enqueue_meta_box_loader' );
	},
	1
);
