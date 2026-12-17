import {Flex} from './flex'


/** Horizontal flex container. */
export class Row extends Flex {}


/** Vertical flex container. */
export class Column extends Flex {

	constructor() {
		super()
		this.direction = 'column'
	}
}
