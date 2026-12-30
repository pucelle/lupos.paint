import {buildPath, CurvePathBuilder} from './curve-path-builder'
import type {StrokeHitOptions} from './helpers/stroke-tester'
import {Box, Matrix, Point} from 'ff-kit'
import {CurveData, CurveType} from '../types'
import {CurvePath, isFilled} from './curve-path'
import {parseSVGPathD} from './helpers/svg-path-d'


/** Represents a compound path made up of independent subpaths. */
export class CurvePathGroup extends CurvePathBuilder {

	/** Creates a compound path from serialized commands, or returns `null` for an empty list. */
	static fromCurveData(dataList: readonly CurveData[]): CurvePathGroup | null {
		return buildPath(CurvePathGroup, dataList)
	}

	/** Make a path from a curve path list. */
	static fromCurvePaths(curvePathList: CurvePath[], closeIt: boolean = false): CurvePathGroup | null {
		if (curvePathList.length === 0) {
			return null
		}

		let path = new CurvePathGroup()
		path.addCurvePaths(curvePathList)

		if (closeIt) {
			path.closePath()
		}

		return path
	}

	/** Parse SVG path data, keeping each absolute move as a separate subpath. */
	static fromSVGPathD(d: string): CurvePathGroup | null {
		let group = new CurvePathGroup()
		parseSVGPathD(d, group)
		return group
	}


	/** Curve path list. */
	readonly curvePaths: CurvePath[] = []

	/** Start point. */
	get startPoint(): Readonly<Point> {
		if (this.curvePaths.length > 0) {
			return this.curvePaths[0].startPoint
		}
		else {
			throw new Error(`Expected an initial move.`)
		}
	}

	/** The current endpoint of the last subpath. */
	get endPoint(): Readonly<Point> {
		return this.getEndCurvePath().endPoint
	}

	/** Add one curve path to the end. */
	addCurvePath(path: CurvePath) {
		this.curvePaths.push(path)
	}

	/** Add a curve path list to the end. */
	addCurvePaths(paths: CurvePath[]) {

		// Note using `push(...list)` with list having more than 6000 elements
		// will cause Maximum call stack exceed error.
		for (let path of paths) {
			this.curvePaths.push(path)
		}
	}

	/** Returns the active subpath. Throws if no subpath has started. */
	private getEndCurvePath(): CurvePath {
		if (this.curvePaths.length === 0) {
			throw new Error(`Expected an active subpath.`)
		}

		return this.curvePaths[this.curvePaths.length - 1]
	}

	/** Begin a new subpath at the specified point. */
	moveTo(x: number, y: number) {
		let path = new CurvePath()
		path.moveTo(x, y)
		this.addCurvePath(path)
	}

	/** Close current path, add a line from end point to start point. */
	closePath() {
		let path = this.getEndCurvePath()
		path.closePath()
	}

	/** Add a curve data item.  */
	addCurveData(data: CurveData) {
		if (data.type === CurveType.MoveTo) {
			this.moveTo(data.x, data.y)
		}
		else {
			this.getEndCurvePath().addCurveData(data)
		}
	}

	/** Combine the cached bounds of all subpaths that have drawable segments. */
	getBoundingBox(): Box | null {
		let box: Box | null = null

		for (let path of this.curvePaths) {
			let bounds = path.getBox()
			if (bounds) {
				if (box) {
					box.unionSelf(bounds)
				}
				else {
					box = bounds.clone()
				}
			}
		}

		return box
	}

	/** Execute a transform and get a new path. */
	transform(matrix: Matrix): CurvePathGroup | null {
		let paths = this.curvePaths.map(c => c.transform(matrix))
		let path = new CurvePathGroup()
		path.addCurvePaths(paths)

		return path
	}

	/** Export as standardized JSON data. */
	toJSON(): CurveData[] {
		let pathData: CurveData[] = []

		for (let path of this.curvePaths) {
			pathData.push(...path.toJSON())
		}

		return pathData
	}

	/**
	 * Check whether a point inside current path group.
	 * Default value of `fillRule` is `nonzero`.
	 */
	isPointInside(point: Point, fillRule: 'nonzero' | 'evenodd' = 'nonzero'): boolean {
		let winding = 0
		for (let path of this.curvePaths) {
			winding += path.getWindingNumber(point)
		}

		return isFilled(winding, fillRule)
	}

	/** A native fallback must test the complete compound path. */
	$supportsStrokeHit(style: StrokeHitOptions): boolean {
		return this.curvePaths.every(path => path.$supportsStrokeHit(style))
	}

	/** Each subpath restarts the dash pattern and has its own caps. */
	isPointInStroke(point: Point, strokeWidth: number, style?: StrokeHitOptions): boolean {
		for (let path of this.curvePaths) {
			if (path.isPointInStroke(point, strokeWidth, style)) {
				return true
			}
		}

		return false
	}

	/** Convert to svg path `d` property. */
	toSVGPathD(): string {
		let d = ''

		for (let path of this.curvePaths) {
			d += path.toSVGPathD()
		}

		return d
	}

	/** Clone current curve path. */
	clone(): CurvePathGroup {
		let group = new CurvePathGroup()
		group.addCurvePaths(this.curvePaths.map(path => path.clone()))

		return group
	}
}
