<?php
/**
 * Shared e2e seed primitives used by theme product seeds.
 *
 * @package BcThemeLayerE2eTesting
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Absolute path to a file under the active theme directory.
 *
 * @param string $relative_path Path relative to the theme root.
 * @return string
 */
function e2e_theme_path( string $relative_path ): string {
	$theme_slug = defined( 'E2E_THEME_SLUG' ) ? E2E_THEME_SLUG : get_stylesheet();

	return WP_CONTENT_DIR . '/themes/' . $theme_slug . '/' . ltrim( $relative_path, '/' );
}

/**
 * Ensure a taxonomy term exists and return its ID.
 *
 * @param string $taxonomy Taxonomy slug.
 * @param string $name     Term name.
 * @return int
 */
function e2e_ensure_term( string $taxonomy, string $name ): int {
	$existing = term_exists( $name, $taxonomy );
	if ( is_array( $existing ) && isset( $existing['term_id'] ) ) {
		return (int) $existing['term_id'];
	}

	$result = wp_insert_term( $name, $taxonomy );
	if ( is_wp_error( $result ) ) {
		echo wp_json_encode( array( 'error' => $result->get_error_message() ) );
		exit( 1 );
	}

	return (int) $result['term_id'];
}

/**
 * ACF image field value shape expected by theme controllers.
 *
 * @param int $attachment_id Attachment post ID.
 * @return array<string, int>
 */
function e2e_acf_image_value( int $attachment_id ): array {
	return array(
		'ID' => $attachment_id,
		'id' => $attachment_id,
	);
}

/**
 * @param string $title Link title.
 * @param string $url   URL.
 * @return array<string, string>
 */
function e2e_link( string $title, string $url ): array {
	return array(
		'title'  => $title,
		'url'    => $url,
		'target' => '',
	);
}

/**
 * Publish or update a post by title.
 *
 * @param string               $title     Post title.
 * @param string               $post_type Post type.
 * @param array<string, mixed> $args      Extra post args.
 * @return int Post ID.
 */
function e2e_upsert_post( string $title, string $post_type, array $args = array() ): int {
	$existing = e2e_get_post_by_title( $title, $post_type );
	$base     = array(
		'post_title'  => $title,
		'post_status' => 'publish',
		'post_type'   => $post_type,
	);

	if ( $existing instanceof WP_Post ) {
		$post_id = wp_update_post(
			array_merge(
				$base,
				$args,
				array( 'ID' => (int) $existing->ID )
			),
			true
		);
	} else {
		$post_id = wp_insert_post( array_merge( $base, $args ), true );
	}

	if ( is_wp_error( $post_id ) ) {
		echo wp_json_encode( array( 'error' => $post_id->get_error_message() ) );
		exit( 1 );
	}

	return (int) $post_id;
}

/**
 * Wrap plain text in a `<p>` for ACF WYSIWYG fields written with update_field().
 *
 * Leave Gutenberg block attribute values as plain text. HTML tags in block JSON
 * do not round-trip through post save.
 *
 * @param string $text Plain text or existing HTML.
 * @return string
 */
function e2e_wysiwyg_plain_text( string $text ): string {
	if ( $text === '' ) {
		return '';
	}

	if ( preg_match( '/<\/?[a-z]/i', $text ) === 1 ) {
		return $text;
	}

	return '<p>' . esc_html( $text ) . '</p>';
}

/**
 * @param int    $attachment_id Attachment post ID.
 * @param string $alt_text      Accessible alternative text.
 */
function e2e_set_attachment_alt_text( int $attachment_id, string $alt_text ): void {
	if ( $attachment_id <= 0 || $alt_text === '' ) {
		return;
	}

	update_post_meta( $attachment_id, '_wp_attachment_image_alt', $alt_text );
}

/**
 * Import an image from an absolute filesystem path.
 *
 * @param string $file     Absolute path to the image.
 * @param string $filename Sideload filename.
 * @param string $alt_text Attachment alt text.
 * @return int Attachment ID, or 0 when the file cannot be imported.
 */
function e2e_import_image_attachment( string $file, string $filename, string $alt_text ): int {
	if ( ! is_readable( $file ) ) {
		return 0;
	}

	e2e_require_media_includes();

	$tmp = wp_tempnam( $filename );
	if ( ! $tmp || ! copy( $file, $tmp ) ) {
		return 0;
	}

	$attachment_id = media_handle_sideload(
		array(
			'name'     => $filename,
			'tmp_name' => $tmp,
		),
		0
	);

	if ( is_wp_error( $attachment_id ) ) {
		return 0;
	}

	$attachment_id = (int) $attachment_id;
	e2e_set_attachment_alt_text( $attachment_id, $alt_text );

	return $attachment_id;
}

/**
 * Load WordPress media helpers used by sideload imports.
 */
function e2e_require_media_includes(): void {
	require_once ABSPATH . 'wp-admin/includes/file.php';
	require_once ABSPATH . 'wp-admin/includes/media.php';
	require_once ABSPATH . 'wp-admin/includes/image.php';
}

/**
 * Import the shared e2e fixture image from the mapped library assets.
 *
 * @return int Attachment ID.
 */
function e2e_import_test_attachment(): int {
	return e2e_import_image_attachment(
		BC_E2E_LIBRARY_DIR . '/assets/test-image-260x174.png',
		'e2e-test.png',
		'E2E test image'
	);
}

/**
 * Delete an existing nav menu by name.
 *
 * @param string $menu_name Menu name.
 */
function e2e_delete_nav_menu_by_name( string $menu_name ): void {
	$menu = wp_get_nav_menu_object( $menu_name );
	if ( $menu ) {
		wp_delete_nav_menu( (int) $menu->term_id );
	}
}

/**
 * Create a nav menu and return its term ID.
 *
 * @param string $menu_name Menu name.
 * @return int
 */
function e2e_create_nav_menu( string $menu_name ): int {
	$menu_id = wp_create_nav_menu( $menu_name );
	if ( is_wp_error( $menu_id ) ) {
		echo wp_json_encode( array( 'error' => $menu_id->get_error_message() ) );
		exit( 1 );
	}

	return (int) $menu_id;
}

/**
 * Add a custom link to a nav menu.
 *
 * @param int    $menu_id Menu term ID.
 * @param string $title   Link title.
 * @param string $url     Link URL.
 * @param int    $parent  Parent menu item ID.
 * @return int Menu item ID.
 */
function e2e_add_menu_link( int $menu_id, string $title, string $url, int $parent = 0 ): int {
	$item_id = wp_update_nav_menu_item(
		$menu_id,
		0,
		array(
			'menu-item-title'     => $title,
			'menu-item-url'       => $url,
			'menu-item-status'    => 'publish',
			'menu-item-type'      => 'custom',
			'menu-item-parent-id' => $parent,
		)
	);

	if ( is_wp_error( $item_id ) ) {
		echo wp_json_encode( array( 'error' => $item_id->get_error_message() ) );
		exit( 1 );
	}

	return (int) $item_id;
}
