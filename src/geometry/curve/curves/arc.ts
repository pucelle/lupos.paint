import {Matrix, Vector, Point, MathUtils} from 'ff-kit'
import {Curve} from './curve'
import {calcPathArcParameter} from './helpers/arc-parameter'
import {EllipseCurve} from './ellipse'
import {arcExtremeTs, arcToCubics, transformEllipseAxes} from './helpers/arc-geometry'
import {ArcData, CurveType} from '../types'


export class ArcCurve extends Curve {

	/** Arc radius. */
	readonly radius: number

	/** Large arc flag, 1 or 0. */
	readonly largeArcFlag: 0 | 1

	/** 
	 * Clockwise flag, 1 or 0.
	 * If is `1`, `endAngle` > `startAngle`.
	 * If is `0`, `endAngle` < `startAngle`.
	 */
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
		radius: number,
		largeArcFlag: 0 | 1,
		clockwiseFlag: 0 | 1
	) {
		super(start, end)

		this.radius = radius
		this.largeArcFlag = largeArcFlag
		this.clockwiseFlag = clockwiseFlag

		let parameters = calcPathArcParameter(start, end, radius, largeArcFlag, clockwiseFlag)
		this.center = parameters.center
		this.startAngle = parameters.startAngle
		this.endAngle = parameters.endAngle
	}

	override getLength(): number {
		return Math.abs(this.endAngle - this.startAngle) * this.radius
	}

	/**
	 * Get an accumulated arc length list.
	 * The got list length is `lengthDivisions` and is cacheable.
	 */
	override getLengths(divisions: number = this.lengthDivisions): number[] {
		if (this.cachedLengths?.length === divisions) {
			return this.cachedLengths
		}

		let lengths: number[] = []
		let pieceLength = Math.abs(this.endAngle - this.startAngle) * this.radius / divisions

		for (let d = 1; d <= divisions; d++) {
			lengths.push(pieceLength * d)
		}

		if (divisions === this.lengthDivisions) {
			this.cachedLengths = lengths
		}

		return lengths
	}

	override getSpacedPoints(divisions: number = this.lengthDivisions): Readonly<Point>[] {
		return this.getPoints(divisions)
	}
	
	/** `u` equals `t` for arc. */
	override mapU2T(u: number): number {
		return u
	}

	/** `u` equals `t` for arc. */
	override mapT2U(t: number): number {
		return t
	}

	pointAt(t: number): Point {

		// θ = startAngle * (1 - t) + endAngle * (t)
		// P(t) = Center + radius * (cosθ, isinθ)

		let {center, startAngle, endAngle, radius} = this
		let sita = MathUtils.mix(startAngle, endAngle, t)
		let cosSita = Math.cos(sita)
		let sinSita = Math.sin(sita)

		let x = center.x + radius * cosSita
		let y = center.y + radius * sinSita
		
		return new Point(x, y)
	}

	override tangentAt(t: number): Vector {

		// θ = startAngle * (1 - t) + endAngle * (t)
		// P(t) = Center + radius * (cosθ, isinθ)
		// dP(t) = radius * (-sinθ, icosθ) * dθ
		// dθ = (endAngle - startAngle) * dt
		// => P'(t) = dP(t)/dt = radius * (-sinθ, icosθ) * (endAngle - startAngle)

		let {startAngle, endAngle, radius} = this
		let sita = MathUtils.mix(startAngle, endAngle, t)
		let cosSita = Math.cos(sita)
		let sinSita = Math.sin(sita)

		let radiansDiff = endAngle - startAngle
		let x = -radius * sinSita * radiansDiff
		let y = radius * cosSita * radiansDiff
		
		return new Vector(x, y)
	}

	override normalAt(t: number, clockwiseFlag: 0 | 1): Vector {
		let {startAngle, endAngle} = this
		let sita = MathUtils.mix(startAngle, endAngle, t)
		let cosSita = Math.cos(sita)
		let sinSita = Math.sin(sita)

		if (this.clockwiseFlag === clockwiseFlag) {
			return new Vector(-cosSita, -sinSita)
		}
		else {
			return new Vector(cosSita, sinSita)
		}
	}

	override curvatureAt(): number {
		return 1 / this.radius
	}

	override getCurvatureAdaptivePoints(maxPixelDiff: number = 0.25, scaling: number = 1): Readonly<Point>[] {
		let divisions = this.getArcCurvatureAdaptiveDivisions(maxPixelDiff, scaling)
		return this.getPoints(divisions)
	}

	private getArcCurvatureAdaptiveDivisions(maxPixelDiff: number, scaling: number) {
		
		// DivisionCount = TotalArcLength / Average((MaxPixelDiff * 8 / C)^0.5)
		let totalArcLength = Math.abs(this.endAngle - this.startAngle) * this.radius
		let arcLength = Math.sqrt(maxPixelDiff * 8 * this.radius)
		let divisions = Math.max(Math.floor(totalArcLength / arcLength * Math.sqrt(scaling)), 1)

		return divisions
	}

	override getCurvatureAdaptiveTs(maxPixelDiff: number = 0.25, scaling: number = 1): number[] {
		let divisions = this.getArcCurvatureAdaptiveDivisions(maxPixelDiff, scaling)
		let ts: number[] = [0]
		
		for (let d = 1; d < divisions; d++) {
			let t = d / divisions
			ts.push(t)
		}

		ts.push(1)

		return ts
	}

	override closestPointTo(point: Point): Readonly<Point> {
		let {startAngle, endAngle, center} = this
		let angle = Vector.fromDiff(point, center).angle()
		let min = Math.min(startAngle, endAngle)
		let max = Math.max(startAngle, endAngle)
		let sita = MathUtils.pickClosestPeriodicValueInRange(angle, Math.PI * 2, min, max)
		let t = (sita - startAngle) / (endAngle - startAngle)

		return this.pointAt(t)
	}
	
	/** Cosine has two symmetric solutions in each revolution. */
	override calcTsByX(x: number): number[] {
		let angle = Math.acos((x - this.center.x) / this.radius)
		return this.findAngleTs(angle, -angle)
	}

	/** Sine has the same value at supplementary angles. */
	override calcTsByY(y: number): number[] {
		let angle = Math.asin((y - this.center.y) / this.radius)
		return this.findAngleTs(angle, Math.PI - angle)
	}

	/** Keep both endpoints, suppress duplicate roots at tangencies and follow sweep order. */
	private findAngleTs(first: number, second: number): number[] {
		let {startAngle, endAngle} = this
		let sweep = endAngle - startAngle
		if (!Number.isFinite(first) || !sweep) {
			return []
		}

		let min = Math.min(startAngle, endAngle)
		let max = Math.max(startAngle, endAngle)
		let ts: number[] = []

		for (let angle of [first, second]) {
			let matches = MathUtils.pickPeriodicValuesInRange(angle, Math.PI * 2, min - 1e-12, max + 1e-12)
			for (let match of matches) {
				let t = Math.max(0, Math.min(1, (match - startAngle) / sweep))
				if (!ts.some(value => Math.abs(value - t) < 1e-12)) {
					ts.push(t)
				}
			}
		}

		return ts.sort((a, b) => a - b)
	}

	protected getUnFulfilledPartOf(startT: number, endT: number): this {
		let {startAngle, endAngle, radius} = this
		let startPoint = this.pointAt(startT)
		let endPoint = this.pointAt(endT)
		let startSita = MathUtils.mix(startAngle, endAngle, startT)
		let endSita = MathUtils.mix(startAngle, endAngle, endT)
		let largeArcFlag: 0 | 1 = Math.abs(endSita - startSita) > Math.PI ? 1 : 0

		return new ArcCurve(startPoint, endPoint, radius, largeArcFlag, this.clockwiseFlag) as this
	}

	protected calcExtremeTs(): number[] {
		return arcExtremeTs(this, 0, Math.PI / 2)
	}

	protected calcXExtremeTs(): number[] {
		return arcExtremeTs(this, 0)
	}

	protected calcYExtremeTs(): number[] {
		return arcExtremeTs(this, Math.PI / 2)
	}

	/** Preserve circular arcs under rotations, reflections and uniform scaling. */
	transform(matrix: Matrix): ArcCurve | EllipseCurve {
		let startPoint = matrix.transformPoint(this.startPoint)
		let endPoint = matrix.transformPoint(this.endPoint)
		let largeArcFlag = this.largeArcFlag
		let clockwiseFlag = (matrix.isMirrored() ? 1 - this.clockwiseFlag : this.clockwiseFlag) as 0 | 1

		if (matrix.isSimilar() && matrix.a * matrix.c + matrix.b * matrix.d === 0) {
			let radius = this.radius * Math.hypot(matrix.a, matrix.b)
			return new ArcCurve(startPoint, endPoint, radius, largeArcFlag, clockwiseFlag)
		}
		else {
			let {radius, angle} = transformEllipseAxes(matrix, this.radius, this.radius, 0)
			return new EllipseCurve(startPoint, endPoint, radius, angle, largeArcFlag, clockwiseFlag)
		}
	}

	/** Approximate the sweep with continuous cubic segments. */
	toCubicBezierCurves() {
		return arcToCubics(this)
	}

	equals(curve: ArcCurve): boolean {
		return this.radius === curve.radius
			&& this.largeArcFlag === curve.largeArcFlag
			&& this.clockwiseFlag === curve.clockwiseFlag
			&& this.startPoint.equals(curve.startPoint)
			&& this.endPoint.equals(curve.endPoint)
	}

	toJSON(): ArcData {
		return {
			type: CurveType.ArcTo,
			r: this.radius,
			cx: this.center.x,
			cy: this.center.y,
			x: this.endPoint.x,
			y: this.endPoint.y,
			startAngle: this.startAngle,
			endAngle: this.endAngle,
			largeArcFlag: this.largeArcFlag,
			clockwiseFlag: this.clockwiseFlag,
		}
	}
}
