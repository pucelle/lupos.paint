import {Box, MathUtils, Matrix, Point, Vector} from 'ff-kit'
import {CurveType, LineData} from '../types'
import {CubicBezierCurve} from './cubic-bezier'
import {Curve} from './curve'


export class LineCurve extends Curve {

	override lengthDivisions = 1

	/** Returns the exact distance between the endpoints without sampling the line. */
	override getLength(): number {
		return this.startPoint.distanceTo(this.endPoint)
	}

	/** `u` equals `t` for lines. */
	override mapU2T(u: number): number {
		return u
	}

	/** `u` equals `t` for lines. */
	override mapT2U(t: number): number {
		return t
	}

	pointAt(t: number): Point {
		return this.startPoint.mix(this.endPoint, t)
	}

	override tangentAt(): Vector {
		return Vector.fromDiff(this.endPoint, this.startPoint)
	}

	override curvatureAt(): number {
		return 0
	}

	override getCurvatureAdaptiveTs(): number[] {
		return [0, 1]
	}

	override getBox(): Box {
		if (this.cachedBox) {
			return this.cachedBox
		}

		let box = Box.fromCoords(this.startPoint, this.endPoint)!
		return this.cachedBox = box
	}

	/** Project onto the segment and clamp projections beyond either endpoint. */
	override closestPointTo(point: Point): Readonly<Point> {
		let start = this.startPoint
		let dx = this.endPoint.x - start.x
		let dy = this.endPoint.y - start.y
		let projection = (point.x - start.x) * dx + (point.y - start.y) * dy
		if (projection <= 0) {
			return start
		}

		let squared = dx * dx + dy * dy
		if (projection >= squared) {
			return this.endPoint
		}

		return this.pointAt(projection / squared)
	}

	override calcTsByX(x: number): number[] {
		let startX = this.startPoint.x
		let endX = this.endPoint.x
		let t = MathUtils.linearInterpolate(x, startX, endX)

		if (t >= 0 && t <= 1) {
			return [t]
		}

		return []
	}

	override calcTsByY(y: number): number[] {
		let startY = this.startPoint.y
		let endY = this.endPoint.y
		let t = MathUtils.linearInterpolate(y, startY, endY)

		if (t >= 0 && t <= 1) {
			return [t]
		}

		return []
	}

	protected calcExtremeTs(): number[] {
		return []
	}

	protected calcXExtremeTs(): number[] {
		return []
	}

	protected calcYExtremeTs(): number[] {
		return []
	}

	protected getUnFulfilledPartOf(startT: number, endT: number): this {
		return new LineCurve(this.pointAt(startT), this.pointAt(endT)) as this
	}

	transform(matrix: Matrix): LineCurve {
		let startPoint = matrix.transformPoint(this.startPoint)
		let endPoint = matrix.transformPoint(this.endPoint)

		return new LineCurve(startPoint, endPoint)
	}

	toCubicBezierCurves(): CubicBezierCurve[] {

		// Mix rate can also be 0 and 1, also make the line.
		// Difference is that in this scene dCurveLength / dt changes too much.

		let c1 = this.startPoint.mix(this.endPoint, 1/3)
		let c2 = this.startPoint.mix(this.endPoint, 2/3)

		return [
			new CubicBezierCurve(this.startPoint, this.endPoint, c1, c2)
		]
	}

	equals(curve: LineCurve): boolean {
		return this.startPoint.equals(curve.startPoint)
			&& this.endPoint.equals(curve.endPoint)
	}

	toJSON(): LineData {
		return {
			type: CurveType.LineTo,
			x: this.endPoint.x,
			y: this.endPoint.y,
		}
	}
}
