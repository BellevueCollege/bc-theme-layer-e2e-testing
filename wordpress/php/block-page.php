<?php
/**
 * Publish one page per block variant for frontend e2e tests.
 *
 * @package BcThemeLayerE2eTesting
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Publish serialized block content as a frontend page.
 *
 * @param string $variant_key  Variant key from the seed request.
 * @param string $block_name   Block name.
 * @param string $post_content Serialized post content.
 * @return array{pageUrl: string}
 */
function e2e_publish_block_frontend_page_content(
	string $variant_key,
	string $block_name,
	string $post_content
): array {
	$page_title = 'E2E Block Frontend — ' . $block_name . ' — ' . $variant_key;

	$existing = e2e_get_post_by_title( $page_title, 'page' );
	if ( $existing ) {
		wp_delete_post( $existing->ID, true );
	}

	$page_id = e2e_insert_published_page( $page_title, $post_content );

	return array(
		'pageUrl' => (string) get_permalink( $page_id ),
	);
}

/**
 * Insert a published page or exit with a JSON error.
 *
 * @param string $page_title   Page title.
 * @param string $post_content Serialized post content.
 * @return int Page ID.
 */
function e2e_insert_published_page( string $page_title, string $post_content ): int {
	$page_id = wp_insert_post(
		array(
			'post_title'   => $page_title,
			'post_status'  => 'publish',
			'post_type'    => 'page',
			'post_content' => $post_content,
		),
		true
	);

	if ( is_wp_error( $page_id ) ) {
		echo wp_json_encode(
			array(
				'error' => $page_id->get_error_message(),
			)
		);
		exit( 1 );
	}

	return (int) $page_id;
}

/**
 * Publish a single serialized block as a frontend page.
 *
 * @param string               $variant_key Variant key from the seed request.
 * @param string               $block_name  Block name.
 * @param array<string, mixed> $attributes  Block attributes.
 * @return array{pageUrl: string}
 */
function e2e_publish_block_frontend_page(
	string $variant_key,
	string $block_name,
	array $attributes
): array {
	$block = array(
		'blockName'    => $block_name,
		'attrs'        => $attributes,
		'innerBlocks'  => array(),
		'innerHTML'    => '',
		'innerContent' => array(),
	);

	return e2e_publish_block_frontend_page_content(
		$variant_key,
		$block_name,
		serialize_block( $block )
	);
}
