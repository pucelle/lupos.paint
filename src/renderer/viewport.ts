import {Box, BoxLike, Coord, Matrix, MatrixLike} from 'ff-kit'


/** Renderer-local coordinates and optional view-space limits for culling. */
export class PaintViewport {

	/** A snapshot prevents external matrix edits from bypassing invalidation. */
	private matrix = Matrix.i()

	/** Null keeps every graphic, including graphics outside the host. */
	private limits: Box | null = null

	/** Schedule just the owning renderer. */
	private changed?: () => void

	constructor(changed?: () => void) {
		this.changed = changed
	}

	/** Transform from scene units into view units. */
	get transform(): Readonly<Matrix> {
		return this.matrix
	}

	set transform(value: MatrixLike) {
		if (!this.matrix.equals(value)) {
			this.matrix = Matrix.fromMatrixLike(value)
			this.changed?.()
		}
	}

	/** Explicit viewport in SVG user units, independent of CSS size and device pixels. */
	get bounds(): Readonly<Box> | null {
		return this.limits
	}

	set bounds(value: BoxLike | null) {
		let next = value ? Box.fromLike(value) : null
		if (next && this.limits?.equals(next) || !next && !this.limits) {
			return
		}

		this.limits = next
		this.changed?.()
	}

	/** Map a point to this target. */
	sceneToView(point: Coord) {
		return this.matrix.transformPoint(point)
	}

	/** A collapsed axis has no unique inverse. */
	viewToScene(point: Coord) {
		if (!this.matrix.getDeterminant()) {
			throw new RangeError('Cannot invert a singular viewport transform.')
		}

		return this.matrix.inverse().transformPoint(point)
	}

	/** Conservative axis-aligned scene bounds, including rotated viewports. */
	getVisibleBox(width: number, height: number) {
		return this.toSceneBox(new Box(0, 0, width, height))
	}

	/** Disable culling when the host has no specified extent or the view collapses. */
	get visibleBox() {
		return this.limits ? this.toSceneBox(this.limits) : null
	}

	/** Map all four corners before taking the enclosing rectangle. */
	private toSceneBox(box: Box) {
		return this.matrix.getDeterminant() ? this.matrix.inverse().transformBox(box) : null
	}
}
