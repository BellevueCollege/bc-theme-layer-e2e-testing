<?php
/**
 * Shared adjacency scenario wrapper for e2e pages.
 *
 * @package BcThemeLayerE2eTesting
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Wrap two adjacent sections in a full-width group with a stable HTML id.
 *
 * Bellevue passes a short slug such as `ann-to-chk`. Sitka already passes the
 * full `e2e-adj-scenario-*` id. Both resolve to `#e2e-adj-scenario-{id}`.
 *
 * @param string $scenario_id  Short slug or full scenario id.
 * @param string $inner_markup Block markup for the pair under test.
 * @return string
 */
function e2e_wrap_adjacency_scenario( string $scenario_id, string $inner_markup ): string {
	$dom_id = str_starts_with( $scenario_id, 'e2e-adj-scenario-' )
		? $scenario_id
		: 'e2e-adj-scenario-' . $scenario_id;
	$escaped_id   = esc_attr( $dom_id );
	$escaped_slug = esc_attr( $scenario_id );

	return <<<MARKUP
<!-- wp:group {"anchor":"{$escaped_slug}","align":"full","layout":{"type":"default"}} -->
<div class="wp-block-group alignfull" id="{$escaped_id}">
{$inner_markup}
</div>
<!-- /wp:group -->
MARKUP;
}
