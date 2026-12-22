/**
 * Activate a tabcordion tab (desktop) or accordion panel (tablet/mobile).
 *
 * @param {import('@playwright/test').Locator} section Root locator for the tabcordion.
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} tabLabel Visible tab / accordion button label.
 * @return {Promise<void>}
 */
export async function activateTabcordionTab( section, testInfo, tabLabel ) {
	if ( testInfo.project.name === 'desktop' ) {
		await section.getByRole( 'tab', { name: tabLabel } ).click();
		return;
	}

	const toggle = section
		.locator( '.accordion-button' )
		.filter( { hasText: tabLabel } )
		.first();
	await toggle.scrollIntoViewIfNeeded();
	await toggle.click();
}

/**
 * Expand the first collapsed tabcordion panel on narrow viewports when panel one is hidden.
 *
 * @param {import('@playwright/test').Locator} section Root locator for the tabcordion.
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} firstTabLabel
 * @return {Promise<void>}
 */
export async function ensureFirstTabcordionPanelVisible(
	section,
	testInfo,
	firstTabLabel
) {
	if ( testInfo.project.name === 'desktop' ) {
		return;
	}

	const panelButton = section
		.locator( '.accordion-button' )
		.filter( { hasText: firstTabLabel } );
	if ( await panelButton.isVisible() ) {
		await panelButton.click();
	}
}
