import {Box, BoxLike, Coord, Matrix, MatrixLike, type Point} from 'ff-kit'
import {ViewDirty} from './view-dirty'


/** Represents the viewport area of the whole scene. */
export class PaintViewport {

	/** A snapshot prevents external matrix edits from bypassing invalidation. */
	private matrix = Matrix.i()

	/**
	 * The inverse camera matrix.
	 * It is `undefined` before the first lookup and `null` for a singular matrix.
	 */
	private inverse?: Matrix | null

	/** Null keeps every graphic, including graphics outside the host. */
	private limits: Box | null | undefined

	/** Managed size only applies until the caller supplies explicit bounds. */
	private automatic: Box | null = null

	/** Schedule just the owning renderer. */
	private changed?: (flags: ViewDirty) => void

	constructor(changed?: (flags: ViewDirty) => void) {
		this.changed = changed
	}

	/** Transform from scene units into view units. */
	get transform(): Readonly<Matrix> {
		return this.matrix
	}

	set transform(value: MatrixLike) {
		let changed = this.$setTransform(value)
		this.changed?.(changed ? ViewDirty.Transform : ViewDirty.None)
	}

	/** @internal Fit during presentation without scheduling a second presentation. */
	$setTransform(value: MatrixLike): boolean {
		if (this.matrix.equals(value)) {
			return false
		}

		this.matrix = Matrix.fromMatrixLike(value)
		this.inverse = undefined

		return true
	}

	/** Explicit viewport in logical view units, independent of CSS size and device pixels. */
	get bounds(): Readonly<Box> | null {
		return this.limits === undefined ? this.automatic : this.limits
	}

	set bounds(value: BoxLike | null | undefined) {
		let before = this.bounds
		this.limits = value ? Box.fromLike(value) : value
		let after = this.bounds
		
		if (before ? !after || !before.equals(after) : after) {
			this.changed?.(ViewDirty.Bounds)
		}
	}

	/** @internal Keep explicit limits, including null, independent of resize. */
	$resize(width: number, height: number) {
		this.automatic = new Box(0, 0, width, height)
	}

	/** Map view vectors and boxes back into scene units when the camera is invertible. */
	get viewToSceneTransform(): Matrix | null {
		return this.getInverse()?.clone() ?? null
	}

	/**
	 * Returns the cached inverse for internal use.
	 * Public callers receive a copy they can modify.
	 */
	private getInverse(): Matrix | null {
		if (this.inverse === undefined) {
			this.inverse = this.matrix.tryInverse()
		}

		return this.inverse
	}

	/** Map a point to this target. */
	sceneToView(point: Coord): Point {
		return this.matrix.transformPoint(point)
	}

	/** A collapsed axis has no unique inverse. */
	viewToScene(point: Coord): Point {
		let inverse = this.getInverse()
		if (!inverse) {
			throw new RangeError('Cannot invert a singular viewport transform.')
		}

		return inverse.transformPoint(point)
	}

	/** Conservative axis-aligned scene bounds, including rotated viewports. */
	getVisibleBox(width: number, height: number): Box | null {
		return this.toSceneBox(new Box(0, 0, width, height))
	}

	/** Disable culling when the host has no specified extent or the view collapses. */
	get visibleBox(): Box | null {
		return this.bounds ? this.toSceneBox(this.bounds) : null
	}

	/** Map all four corners before taking the enclosing rectangle. */
	private toSceneBox(box: Readonly<Box>): Box | null {
		return this.getInverse()?.transformBox(box) ?? null
	}
}
