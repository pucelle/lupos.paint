import {PaintResourceType} from '../core/paint-types'
import {PaintResource} from '../core'
import type {ShapePath} from './shapes/shape'


/** A local clip. Reassign path or invalidate after editing curves in place. */
export class ClipPath extends PaintResource {

	/** Built-in renderer type. */
	override get resourceType(): PaintResourceType {
		return PaintResourceType.ClipPath
	}

	/** Clip geometry, shared without conversion to path command data. */
	private geometry: ShapePath

	constructor(path: ShapePath = null) {
		super()
		this.geometry = path
	}

	/** Geometry inside which painting is visible. */
	get path(): ShapePath {
		return this.geometry
	}

	set path(value: ShapePath) {
		if (this.geometry !== value) {
			this.geometry = value
			this.invalidate()
		}
	}

	/** Rule for intersecting clip regions. */
	private _fillRule: 'nonzero' | 'evenodd' = 'nonzero'

	get fillRule(): 'nonzero' | 'evenodd' {
		return this._fillRule
	}

	set fillRule(value: 'nonzero' | 'evenodd') {
		if (this._fillRule !== value) {
			this._fillRule = value
			this.invalidate()
		}
	}
}
