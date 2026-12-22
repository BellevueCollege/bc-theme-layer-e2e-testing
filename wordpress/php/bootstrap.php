<?php
/**
 * Shared e2e PHP bootstrap loaded from the mapped library tree.
 *
 * @package BcThemeLayerE2eTesting
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! defined( 'BC_E2E_LIBRARY_DIR' ) ) {
	define( 'BC_E2E_LIBRARY_DIR', __DIR__ );
}

require_once __DIR__ . '/query.php';
require_once __DIR__ . '/seed.php';
require_once __DIR__ . '/block-page.php';
require_once __DIR__ . '/adjacency.php';
