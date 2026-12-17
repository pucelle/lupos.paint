import {defineElement, PaintParentalElement} from '../core/base'
import {PaintTemplateData} from './types-data'


/** 
 * It works just like a `<template>` element,
 * and can also be used like a `DocumentFragment`.
 * Normally use it to cache intermidate render result.
 */
export class PaintTemplateElement extends PaintParentalElement<PaintTemplateData>
	implements Omit<PaintTemplateData, 'tagName' | 'children'>
{

	toJSON(): PaintTemplateData {
		return {
			id: this.id,
			tagName: this.tagName as 'template',
		}
	}
}


defineElement('template', PaintTemplateElement)