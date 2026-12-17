import type {CurvePath} from '../../geometry'
import {Path} from '../path'
import type {PaintSource} from '../shapes/shape'


/** A path whose source is derived from the element's geometry properties. */
export abstract class GeneratedPath extends Path {

	/** Unmodified geometry shared by all reshape options and views. */
	private generated: CurvePath | undefined

	constructor(fill: PaintSource, stroke: PaintSource) {
		super(null, fill)
		this.stroke = stroke
	}

	/** Generate the source only when measurement or rendering needs it. */
	override get path(): CurvePath {
		return this.generated ??= this.createSource()
	}

	/** Build one continuous path in local coordinates. */
	protected abstract createSource(): CurvePath

	/** Only changes to the input coordinates require rebuilding the source. */
	protected invalidateSource() {
		this.generated = undefined
		this.invalidateGeometry()
	}
}
