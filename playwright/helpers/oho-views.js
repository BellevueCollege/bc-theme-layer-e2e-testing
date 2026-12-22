/**
 * @param {import('@playwright/test').Locator} form
 * @param {string} selectName
 * @param {string} optionLabel
 */
async function selectListingFilterOption( form, selectName, optionLabel ) {
	const selectById = form.locator( `select#${ selectName }` );
	if ( await selectById.count() ) {
		await selectById.selectOption( { label: optionLabel } );
		return;
	}

	const namedSelect = form.locator( `select[name="${ selectName }"]` );
	if ( await namedSelect.count() ) {
		await namedSelect.selectOption( { label: optionLabel } );
		return;
	}

	const selectWithOption = form.locator( 'select' ).filter( {
		has: form.locator( 'option', { hasText: optionLabel } ),
	} );
	await selectWithOption.first().selectOption( { label: optionLabel } );
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} viewMachineName OHO Views machine name (form id suffix).
 * @param {Record<string, string>} selectValues Select name → option label.
 * @return {Promise<void>}
 */
export async function submitListingFilters(
	page,
	viewMachineName,
	selectValues
) {
	const form = page.locator(
		`form.view__form[id^="oho-views-form-${ viewMachineName }"]`
	);
	await form.waitFor( { state: 'attached' } );

	for ( const [ selectName, optionLabel ] of Object.entries( selectValues ) ) {
		await selectListingFilterOption( form, selectName, optionLabel );
	}

	await form.getByRole( 'button', { name: 'Submit Search' } ).click();
}

/**
 * Fill a listing Search field and submit the OHO Views form.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} viewMachineName OHO Views machine name (form id suffix).
 * @param {string} searchQuery Listing search text.
 * @return {Promise<void>}
 */
export async function submitListingSearch(
	page,
	viewMachineName,
	searchQuery
) {
	const form = page.locator(
		`form.view__form[id^="oho-views-form-${ viewMachineName }"]`
	);
	await form.waitFor( { state: 'attached' } );
	await form.getByRole( 'textbox', { name: 'Search' } ).fill( searchQuery );
	await form.getByRole( 'button', { name: 'Submit Search' } ).click();
}
