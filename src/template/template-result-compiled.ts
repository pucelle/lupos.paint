import {CompiledTemplateResult} from 'lupos'
import {PaintTemplateMaker} from './template-maker'


/** Specialize the common result constructor for Paint literals. */
export const PaintCompiledTemplateResult = CompiledTemplateResult<PaintTemplateMaker>
export type PaintCompiledTemplateResult = CompiledTemplateResult<PaintTemplateMaker>


/** A compiled HTML result also inherits the common constructor. Only Paint makers produce scene nodes. */
export function isPaintCompiledTemplateResult(value: unknown): value is PaintCompiledTemplateResult {
	return value instanceof CompiledTemplateResult && value.maker instanceof PaintTemplateMaker
}


/** Older generated modules import the same constructor under this name. */
export {PaintCompiledTemplateResult as PaintTemplateResult}


/** Compile a paint literal with luc so tags can resolve lexical constructors. */
export function paint(_strings: TemplateStringsArray, ..._values: unknown[]): PaintCompiledTemplateResult {
	throw new Error('Uncompiled paint template. Compile this file with the Lupos compiler (luc -e).')
}
