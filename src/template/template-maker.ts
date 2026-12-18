import type {Disposable, TemplateMaker} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import type {PaintNode} from '../core/nodes/node'
import {PaintTemplate} from './template'
import type {PaintTemplateSlot} from './template-slot'


/** State and closures created once per instance of a compiled paint literal. */
export interface PaintTemplateInitResult {

	/** Static roots and dynamic ranges in source order. */
	roots: readonly (PaintNode | PaintTemplateSlot)[]

	/** Apply dynamic inputs after render tracking has ended. */
	update?(values: readonly unknown[], previous: readonly unknown[] | undefined): void

	/** Release event handlers and nested slots when this instance is discarded. */
	parts?: readonly Disposable[]
}


/** A dynamic tag can supply its own already constructed element. */
export type PaintTemplateInitFN = (context: unknown, element?: PaintElement) => PaintTemplateInitResult

/** Compatibility with the original paint initializer type. */
export type PaintTemplateInstance = PaintTemplateInitResult


/** Shared initialization code hoisted once per compiled literal. */
export class PaintTemplateMaker implements TemplateMaker<PaintTemplate, unknown, PaintElement> {

	/** Generated initializer. */
	readonly init: PaintTemplateInitFN

	constructor(init: PaintTemplateInitFN) {
		this.init = init
	}

	/** Initialize a detached subtree before applying expression values. */
	make(context: unknown, element?: PaintElement) {
		return new PaintTemplate(this.init(context, element), this, context)
	}
}
