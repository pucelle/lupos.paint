import type {Disposable, FlatTemplateParts, Part, PartPositionType, TemplateMaker} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import type {PaintNode} from '../core/nodes/node'
import {PaintTemplate} from './template'


/** Represents a disposable template part. A `null` position skips connection callbacks. */
export type PaintTemplatePart =
	| readonly [Part & Disposable, PartPositionType]
	| readonly [Disposable, null]


/** State and closures created once per instance of a compiled paint literal. */
export interface PaintTemplateInitResult {

	/** The root nodes in source order, including markers for dynamic ranges. */
	roots: readonly PaintNode[]

	/** Apply dynamic inputs after render tracking has ended. */
	update?(values: readonly unknown[], previous: readonly unknown[] | undefined): void

	/** The slots, projections, and disposable blocks managed by the template lifecycle. */
	parts?: FlatTemplateParts<PaintTemplatePart>
}


/** A dynamic tag can supply its own already constructed element. */
export type PaintTemplateInitFN = (context: unknown, element?: PaintElement) => PaintTemplateInitResult


/** Shared initialization code hoisted once per compiled literal. */
export class PaintTemplateMaker implements TemplateMaker<PaintTemplate, unknown, PaintElement> {

	/** Generated initializer. */
	readonly init: PaintTemplateInitFN

	constructor(init: PaintTemplateInitFN) {
		this.init = init
	}

	/** Initialize a detached subtree before applying expression values. */
	make(context: unknown, element?: PaintElement): PaintTemplate {
		return new PaintTemplate(this.init(context, element), this, context)
	}
}
