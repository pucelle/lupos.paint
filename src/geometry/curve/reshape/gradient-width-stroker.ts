import {MathUtils, Point, Vector} from 'ff-kit'
import type {CurvePath} from '../curve-paths/curve-path'
import {LineCurve, type Curve} from '../curves'
import {DashArrayGenerator} from './helpers/dash-array'
import {calcRoundLineJoinBezierCurve, withinMiterLimit} from './helpers/line-join'
import {connectTwoLineSegments, makeRadial, strokeEndpointDirection} from './helpers/line-segments'
import {calcRoundLineCap} from './helpers/line-cap'


/** Represents a visible dash and its position along the original path. */
interface DashPart {

	/** The centerline of the dash. */
	path: CurvePath

	/** The distance from the start of the full path to the start of the dash. */
	startLength: number
}


/** Represents a variable-width stroke sampled along a path. */
export class GradientWidthStroker {

	private curvePath: CurvePath

	/** Affects curve division. */
	private viewScaling: number

	private curveIndexRange: [number, number] | undefined
	private startWidth: number
	private endWidth: number
	private power: number

	private lineCap: 'butt' | 'round' | 'square'
	private lineJoin: 'bevel' | 'round' | 'miter'
	private miterLimit: number
	private dashArrayGenerator: DashArrayGenerator | null
	
	private gradientLength: number = 0
	private lengthBeforeGradient: number = 0

	constructor(
		curvePath: CurvePath,
		viewScaling: number = 1,
		curveIndexRange: [number, number] | undefined,
		startWidth: number,
		endWidth: number,
		power: number = 1,
		lineCap: 'butt' | 'round' | 'square' = 'butt',
		lineJoin: 'bevel' | 'round' | 'miter' = 'miter',
		miterLimit: number = 10,
		dashArray: number[] | null = null,
		dashOffset: number = 0,
	) {
		this.curvePath = curvePath
		this.viewScaling = viewScaling
		this.curveIndexRange = curveIndexRange
		this.startWidth = startWidth
		this.endWidth = endWidth
		this.power = power
		this.lineCap = lineCap
		this.lineJoin = lineJoin
		this.miterLimit = miterLimit

		this.dashArrayGenerator = dashArray?.some(length => length > 0)
			? new DashArrayGenerator(dashArray, dashOffset)
			: null
			
		this.initGradientLengths()
	}

	/** Make the length of the part that should do gradient stroke. */
	private initGradientLengths() {
		if (this.curveIndexRange) {
			let startRange = Math.min(this.curveIndexRange[0], this.curvePath.curves.length)
			let endRange = Math.min(this.curveIndexRange[1], this.curvePath.curves.length)
		
			for (let i = 0; i < startRange; i++) {
				this.lengthBeforeGradient += this.curvePath.curves[i].getLength()
			}

			for (let i = startRange; i < endRange; i++) {
				this.gradientLength += this.curvePath.curves[i].getLength()
			}
		}
		else {
			this.gradientLength = this.curvePath.getLength()
		}
	}

	/** Get gradient rate by current arc length. */
	private getGradientRateAtLength(length: number): number {
		if (this.curveIndexRange) {
			if (length < this.lengthBeforeGradient) {
				return 0
			}

			return MathUtils.linearStep(length - this.lengthBeforeGradient, 0, this.gradientLength)
		}
		else {
			return length / this.curvePath.getLength()
		}
	}

	/** Get gradient rate by current arc length. */
	private getStrokeWidthAtLength(length: number): number {
		let rate = this.getGradientRateAtLength(length)
		return MathUtils.mix(this.startWidth, this.endWidth,  Math.pow(rate, this.power))
	}

	/** Returns the visible dashes, or `null` for a solid stroke. */
	getDashParts(tipTolerance = 0): DashPart[] | null {
		if (!this.dashArrayGenerator) {
			return null
		}

		let totalLength = this.curvePath.getLength()
		if (!Number.isFinite(totalLength)) {
			return []
		}

		let tipStart = this.lengthBeforeGradient + this.gradientLength - tipTolerance
		let currentLength = 0
		let parts: DashPart[] = []

		for (let dashItem of this.dashArrayGenerator.iterate()) {
			let strokeWidth = this.getStrokeWidthAtLength(currentLength)

			// A zero-width tip cannot advance in local stroke units. Use the mean width to start.
			if (currentLength === 0 && strokeWidth === 0) {
				strokeWidth = (this.startWidth + this.endWidth) / 2
			}

			let startLength = currentLength + dashItem.empty * strokeWidth
			let endLength = currentLength + (dashItem.empty + dashItem.solid) * strokeWidth
			let startU = startLength / totalLength

			if (startU >= 1 || !(strokeWidth > 0)) {
				break
			}

			// Skip zero-length solids and stop once a taper no longer advances along the path.
			if (dashItem.solid === 0) {
				currentLength = endLength
				continue
			}

			if (endLength <= currentLength) {
				break
			}

			let endU = Math.min(endLength / totalLength, 1)
			let startT = this.curvePath.mapU2T(startU)
			let endT = this.curvePath.mapU2T(endU)
			currentLength = endLength

			// Distinct arc lengths can round to the same parameter near a tapered tip.
			if (startT === endT) {
				continue
			}

			let curvePart = this.curvePath.partOf(startT, endT)
	
			// Whole curves may belong to the source path.
			// Only a span shorter than one curve is guaranteed to contain new segments exclusively.
			let count = this.curvePath.curves.length
			let span = endT * count - startT * count
			if (span > 0 && span < 1) {
				for (let curve of curvePart.curves) {
					curve.lengthDivisions = Math.ceil(span * curve.lengthDivisions)
				}
			}

			parts.push({
				path: curvePart,
				startLength,
			})

			// Stop only when both the remaining taper and its width fit within the tolerance.
			if (endT >= 1 || (endLength > tipStart && strokeWidth < tipTolerance)) {
				break
			}
		}

		return parts
	}

	/** Returns the outline segments for a solid stroke or one dash. */
	generate(path: CurvePath, pathStartLength: number): Curve[] {
		let curves: Curve[] = []
		let {leftList, rightList} = this.doCurvePathSampling(path, pathStartLength)

		if (!leftList.length) {
			return curves
		}

		// Connect left.
		for (let i = 0; i < leftList.length; i++) {
			this.connectSegments(leftList[i], i === leftList.length - 1 ? undefined : leftList[i + 1], curves)
		}

		// Connect left end to right start.
		this.connectSides(leftList[leftList.length - 1], rightList[0], curves)

		// Connect right.
		for (let i = 0; i < rightList.length; i++) {
			this.connectSegments(rightList[i], i === rightList.length - 1 ? undefined : rightList[i + 1], curves)
		}

		// Connect right end to left start.
		this.connectSides(rightList[rightList.length - 1], leftList[0], curves)

		return curves
	}

	/** Sampling curve path for points, and make left and right stroke curve points. */
	private doCurvePathSampling(
		path: CurvePath,
		pathStartLength: number
	): {leftList: Point[][]; rightList: Point[][]} {
		let currentLength = 0

		// Assume a vector going down, `left` is where the vector pointed after anti-clockwise rotation 90°.
		let leftList: Point[][] = []
		let rightList: Point[][] = []

		for (let i = 0; i < path.curves.length; i++) {
			let curve = path.curves[i]
			let length = curve.getLength()

			// Smoothing can consume an entire line. Repeated sampling may still give it a tiny length.
			if (length === 0 || curve instanceof LineCurve && curve.startPoint.equals(curve.endPoint)) {
				continue
			}

			let {left, right} = this.doCurveSampling(curve, pathStartLength + currentLength, length)

			leftList.push(left)
			rightList.push(right)

			currentLength += length
		}

		rightList.reverse()

		return {
			leftList,
			rightList,
		}
	}

	/** Samples both edges of a curve in opposite directions around the outline. */
	private doCurveSampling(curve: Curve, startLength: number, length: number): {left: Point[], right: Point[]} {
		let left: Point[] = []
		let right: Point[] = []
		let ts: number[] = curve.getCurvatureAdaptiveTs(undefined, this.viewScaling)

		for (let i = 0; i < ts.length; i++) {
			let t = ts[i]
			let point = curve.pointAt(t)
			let normal: Vector
			let reversal = false

			if (t === 0 || t === 1) {
				normal = strokeEndpointDirection(curve, t)
			}
			else {
				normal = curve.tangentAt(t)

				// At a reversal the derivative vanishes and the two stroke edges swap sides.
				if (normal.getLengthSquare() <= Number.EPSILON * length * length) {
					normal = Vector.fromDiff(point, curve.pointAt(ts[i - 1]))
					reversal = true
				}
				normal.normalizeSelf()
			}

			let u = curve.mapT2U(t)
			let width = this.getStrokeWidthAtLength(startLength + u * length)

			normal.rotateSelf(Math.PI / 2).multiplyScalarSelf(-width / 2)

			let leftPoint = point.add(normal)
			let rightPoint = point.add(normal.negativeSelf())
			left.push(leftPoint)
			right.push(rightPoint)

			if (reversal) {
				left.push(rightPoint)
				right.push(leftPoint)
			}
		}

		right.reverse()

		return {
			left,
			right,
		}
	}

	/** Joins adjacent stroke edges and appends the completed segments to the outline. */
	private connectSegments(segments1: Point[], segments2: Point[] | undefined, curves: Curve[]) {
		let join = segments2 && connectTwoLineSegments(segments1, segments2)
		let end = segments1.length - (join ? 2 : 1)
		for (let i = 0; i < end; i++) {
			curves.push(new LineCurve(segments1[i], segments1[i + 1]))
		}

		if (!segments2) {
			return
		}

		if (!join) {
			let last = segments1[end]
			if (!last.equals(segments2[0])) {
				curves.push(new LineCurve(last, segments2[0]))
			}
			return
		}

		// The second ray points back toward the corner, opposite to the outgoing edge.
		if (!join.outerIntersected || this.lineJoin === 'miter'
			&& withinMiterLimit(-join.radial1.vector.dot(join.radial2.vector), this.miterLimit)
		) {
			curves.push(new LineCurve(segments1[end], join.point))
			segments2[0] = join.point
		}
		else {
			let corner = segments1[end + 1]
			curves.push(new LineCurve(segments1[end], corner))

			curves.push(this.lineJoin === 'round'
				? calcRoundLineJoinBezierCurve(corner, segments2[0], join.point)
				: new LineCurve(corner, segments2[0])
			)
		}
	}

	/** Closes the outline between the two stroke edges. */
	private connectSides(segments1: Point[], segments2: Point[], curves: Curve[]) {
		let last = segments1.length - 1
		let start = segments1[last]
		let end = segments2[0]

		// A collapsed edge has no direction from which to extend a cap.
		if (this.lineCap === 'butt' || start.equals(end)
			|| start.equals(segments1[last - 1]) || end.equals(segments2[1])
		) {
			curves.push(new LineCurve(start, end))
			return
		}

		let radial1 = makeRadial(segments1, last, 1)
		let radial2 = makeRadial(segments2, 0, -1)

		if (this.lineCap === 'round') {
			curves.push(...calcRoundLineCap(radial1, radial2))
		}
		else {
			let radius = start.distanceTo(end) / 2
			let point1 = start.add(radial1.vector.multiplyScalar(radius))
			let point2 = end.add(radial2.vector.multiplyScalar(radius))

			curves.push(
				new LineCurve(start, point1),
				new LineCurve(point1, point2),
				new LineCurve(point2, end)
			)
		}
	}
}
