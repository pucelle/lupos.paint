import {Matrix, MathUtils, Point, Vector} from 'ff-kit'
import type {CubicBezierCurve} from './cubic-bezier'
import {Curve} from './curve'
import {calcPathEllipseParameter} from './helpers/ellipse-parameter'
import {arcExtremeTs, arcToCubics, closestCircularPoint, subarcFlag, transformEllipseAxes} from './helpers/arc-geometry'
import {CurveType, EllipseData} from '../types'


export class EllipseCurve extends Curve {

	/** Ellipse radius. */
	readonly radius: Readonly<Vector>

	/** X axis rotation in clockwise direction. */
	readonly xAxisAngle: number

	/** Large arc flag, 1 or 0. */
	readonly largeArcFlag: 0 | 1

	/** Clockwise flag, 1 or 0. */
	readonly clockwiseFlag: 0 | 1

	/** Center coordinate. */
	readonly center: Readonly<Point>

	/** Start angle in radians, betweens -2π ~ 2π. */
	readonly startAngle: number

	/** End angle in radians, betweens -2π ~ 2π. */
	readonly endAngle: number

	constructor(
		start: Point,
		end: Point,
		radius: Vector,
		xAxisAngle: number,
		largeArcFlag: 1 | 0,
		clockwiseFlag: 1 | 0
	) {
		super(start, end)

		this.xAxisAngle = xAxisAngle
		this.largeArcFlag = largeArcFlag
		this.clockwiseFlag = clockwiseFlag

		let parameters = calcPathEllipseParameter(start, end, radius, xAxisAngle, largeArcFlag, clockwiseFlag)
		this.radius = parameters.radius
		this.center = parameters.center
		this.startAngle = parameters.startAngle
		this.endAngle = parameters.endAngle
	}

	/** Equal radii permit exact projection even for a rotated circular arc. */
	override closestPointTo(point: Point): Readonly<Point> {
		return this.radius.x === this.radius.y
			? closestCircularPoint(this, point, this.xAxisAngle)
			: super.closestPointTo(point)
	}

	override tangentAt(t: number): Vector {

		// θ = startAngle * (1 - t) + endAngle * (t)
		// P(t) = Center + (rx * cosθ, ry * isinθ) * (cosψ, isinψ)
		// dP(t) = (-rx * sinθ, ry * icosθ) * (cosψ, isinψ) * dθ
		// dθ = (endAngle - startAngle) * dt
		// => P'(t) = dP(t)/dt
		//    = (-rx * sinθ, ry * icosθ) * (cosψ, isinψ) * (endAngle - startAngle)
		//    = ((-rx * sinθcosψ - ry * cosθsinψ) + i(-rx * sinθsinψ + ry * icosθcosψ)) * (endAngle - startAngle)

		let {startAngle, endAngle, radius} = this
		let cosFi = Math.cos(this.xAxisAngle)
		let sinFi = Math.sin(this.xAxisAngle)

		let sita = MathUtils.mix(startAngle, endAngle, t)
		let cosSita = Math.cos(sita)
		let sinSita = Math.sin(sita)

		let radiansDiff = endAngle - startAngle
		let x = (-radius.x * sinSita * cosFi - radius.y * cosSita * sinFi) * radiansDiff
		let y = (-radius.x * sinSita * sinFi + radius.y * cosSita * cosFi) * radiansDiff
		
		return new Vector(x, y)
	}

	protected calcExtremeTs(): number[] {
		return [...this.calcXExtremeTs(), ...this.calcYExtremeTs()].sort((a, b) => a - b)
	}

	protected calcXExtremeTs(): number[] {
		let {xAxisAngle, radius} = this
		let angle = Math.atan2(-radius.y * Math.sin(xAxisAngle), radius.x * Math.cos(xAxisAngle))
		return arcExtremeTs(this, angle)
	}

	protected calcYExtremeTs(): number[] {
		let {xAxisAngle, radius} = this
		let angle = Math.atan2(radius.y * Math.cos(xAxisAngle), radius.x * Math.sin(xAxisAngle))
		return arcExtremeTs(this, angle)
	}

	/**
	 * Returns the selected elliptical arc with its original sweep direction
	 * and a recalculated large-arc flag.
	 */
	protected getUnFulfilledPartOf(startT: number, endT: number): this {
		let start = this.pointAt(startT)
		let end = this.pointAt(endT)
		let large = subarcFlag(this, startT, endT)
		return new EllipseCurve(start, end, this.radius, this.xAxisAngle, large, this.clockwiseFlag) as this
	}

	pointAt(t: number): Point {

		// θ = startAngle * (1 - t) + endAngle * (t)
		// P(t) = Center + (rx * cosθ, ry * isinθ) * (cosψ, isinψ)
		let {center, startAngle, endAngle, radius} = this
		let cosFi = Math.cos(this.xAxisAngle)
		let sinFi = Math.sin(this.xAxisAngle)
		let sita = MathUtils.mix(startAngle, endAngle, t)
		let cosSita = Math.cos(sita)
		let sinSita = Math.sin(sita)

		let x = center.x + radius.x * cosFi * cosSita - radius.y * sinFi * sinSita
		let y = center.y + radius.x * sinFi * cosSita + radius.y * cosFi * sinSita
		
		return new Point(x, y)
	}

	transform(matrix: Matrix): EllipseCurve {
		let startPoint = matrix.transformPoint(this.startPoint)
		let endPoint = matrix.transformPoint(this.endPoint)
		let clockwiseFlag = (matrix.isMirrored() ? 1 - this.clockwiseFlag : this.clockwiseFlag) as 0 | 1
		let {radius, angle} = transformEllipseAxes(matrix, this.radius.x, this.radius.y, this.xAxisAngle)

		return new EllipseCurve(startPoint, endPoint, radius, angle, this.largeArcFlag, clockwiseFlag)
	}
	
	/** Approximate the sweep with continuous cubic segments. */
	toCubicBezierCurves(): CubicBezierCurve[] {
		return arcToCubics(this)
	}

	equals(curve: EllipseCurve): boolean {
		return this.radius.equals(curve.radius)
			&& this.xAxisAngle === curve.xAxisAngle
			&& this.largeArcFlag === curve.largeArcFlag
			&& this.clockwiseFlag === curve.clockwiseFlag
			&& this.startPoint.equals(curve.startPoint)
			&& this.endPoint.equals(curve.endPoint)
	}

	toJSON(): EllipseData {
		return {
			type: CurveType.EllipseTo,
			rx: this.radius.x,
			ry: this.radius.y,
			cx: this.center.x,
			cy: this.center.y,
			x: this.endPoint.x,
			y: this.endPoint.y,
			startAngle: this.startAngle,
			endAngle: this.endAngle,
			xAxisAngle: this.xAxisAngle,
			largeArcFlag: this.largeArcFlag,
			clockwiseFlag: this.clockwiseFlag,
		}
	}
}
