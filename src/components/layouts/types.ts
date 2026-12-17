/** Main axis and physical placement order. */
export type FlexDirection = 'row' | 'column' | 'row-reverse' | 'column-reverse'


/** Distribution of space remaining after flex allocation. */
export type FlexJustifyContent =
	| 'start'
	| 'center'
	| 'end'
	| 'space-between'
	| 'space-around'
	| 'space-evenly'
