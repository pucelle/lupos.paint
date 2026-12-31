import {paint, type PaintCompiledTemplateResult} from 'lupos.paint'
import {Box, Direction, Matrix, ObjectUtils, type Point} from 'ff-kit'
import {PaintComponent, type PaintElement} from '../../core'
import {Line, Polygon, Rect} from '../../elements'


/** Specifies which directions can start a resize. */
export enum ResizeMode {

	/** Disables all resize targets while allowing the outline to remain visible. */
	None,

	/** Enables the four corners. */
	Corners,

	/** Enables the four sides and their midpoint handles. */
	Sides,

	/** Enables all corners and sides. */
	CornersAndSides,

	/** Enables the top and bottom sides for vertical resizing. */
	VerticalSides,

	/** Enables the left and right sides for horizontal resizing. */
	HorizontalSides,
}


/** Configures the appearance and hit areas of resize handles in logical view pixels. */
export interface ResizeHandleOptions {

	/** The enabled directions. Defaults to `ResizeMode.CornersAndSides`. */
	mode?: ResizeMode

	/** The side length of each square marker. Defaults to `7`. */
	handleSize?: number

	/** The side length of each marker's hit area. Defaults to `14`. */
	hitSize?: number

	/** The shared outline and marker border color. Defaults to `#397dec`. */
	stroke?: string

	/** The outline color. Overrides `stroke` for the outline. */
	outlineStroke?: string

	/** The marker border color. Overrides `stroke` for the markers. */
	handleStroke?: string

	/** The width of the outline and marker borders. Defaults to `1`. */
	strokeWidth?: number

	/** The opacity of the outline and marker borders, from `0` to `1`. Defaults to `1`. */
	strokeOpacity?: number

	/** The marker fill color. Defaults to `white`. */
	fill?: string

	/** The marker fill opacity, from `0` to `1`. Defaults to `1`. */
	fillOpacity?: number

	/** Whether to draw the outline. Hiding it keeps side hit areas active. Defaults to `true`. */
	showEdges?: boolean

	/** Whether to show the markers and enable their hit areas. Defaults to `true`. */
	showHandles?: boolean

	/** The width of each side's hit area. Defaults to `10`. Set to `0` to disable it. */
	edgeHitSize?: number
}


/** Applies the shared stroke before its overrides and excludes controller options. */
const HANDLE_OPTION_KEYS: (keyof ResizeHandleOptions)[] = [
	'mode',
	'handleSize',
	'hitSize',
	'stroke',
	'outlineStroke',
	'handleStroke',
	'strokeWidth',
	'strokeOpacity',
	'fill',
	'fillOpacity',
	'showEdges',
	'showHandles',
	'edgeHitSize',
]


/** The initial color of the outline and marker borders. */
const DEFAULT_STROKE = '#397dec'


/** The four edge targets in drawing order. */
const SIDES = Direction.StraightDirections


/** The marker targets in drawing order. */
const DIRECTIONS = [...SIDES, ...Direction.ObliqueDirections]


/** Resize cursors for successive 45-degree steps, starting at the horizontal axis. */
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']


/** Represents a resize outline with fixed-size handles that remain usable at any zoom. */
export class ResizeHandles extends PaintComponent {

	/** Maps each hit target to its resize direction in the box's local coordinates. */
	readonly directions = new Map<PaintElement, Direction>()

	/** The outline while the component is connected. */
	outline: Polygon | null = null

	/** The enabled resize directions. */
	mode = ResizeMode.CornersAndSides

	/** The side length of each marker in view pixels. */
	handleSize = 7

	/** The side length of each marker's hit area in view pixels. */
	hitSize = 14

	/** Whether to draw the outline independently of the hit targets. */
	showEdges = true

	/** Whether to display the markers and enable their hit areas. */
	showHandles = true

	/** The width of the transparent hit area along each enabled side. */
	edgeHitSize = 10

	/** The last color assigned to both borders. */
	private _stroke = DEFAULT_STROKE

	/** The outline color. */
	outlineStroke = DEFAULT_STROKE

	/** The marker border color. */
	handleStroke = DEFAULT_STROKE

	/** The width of both borders in view pixels. */
	strokeWidth = 1

	/** The opacity of both borders. */
	strokeOpacity = 1

	/** The marker fill color. */
	fill = 'white'

	/** The opacity of the marker interiors. */
	fillOpacity = 1

	/** The target bounds at the last refresh. */
	private box = new Box(0, 0, 0, 0)

	/** The projection from target coordinates to view pixels. */
	private matrix = Matrix.i()

	/** Creates fixed-size handles with optional style and hit area overrides. */
	constructor(options?: ResizeHandleOptions) {
		super()

		if (options) {
			this.configure(options)
		}
	}

	/** The shared border color. Assigning it resets both individual colors. */
	get stroke(): string {
		return this._stroke
	}

	/** Applies a common border color to the outline and all markers. */
	set stroke(value: string) {
		this._stroke = this.outlineStroke = this.handleStroke = value
	}

	/** Applies the supplied options and preserves omitted settings. */
	configure(options: ResizeHandleOptions) {
		ObjectUtils.assignWithKeys(this, options, HANDLE_OPTION_KEYS)
		this.willUpdate()
	}

	/** Snapshots the target geometry so later mutations cannot affect a queued render. */
	updateBox(box: Box, matrix: Matrix) {
		if (!this.box.equals(box) || !this.matrix.equals(matrix)) {
			this.box.copyFrom(box)
			this.matrix.copyFrom(matrix)
			this.willUpdate()
		}
	}

	/** Renders the edge targets first so markers win at intersections. */
	protected override render(): PaintCompiledTemplateResult {
		let {box, matrix} = this
		let points: Point[] = []
		let cursors: string[] = []

		// Edges and markers share the same projection for each direction.
		for (let direction of DIRECTIONS) {
			points[direction.value] = matrix.transformPoint(box.anchorPointAt(direction))
			cursors[direction.value] = this.cursorFor(direction)
		}

		let corners = [
			points[Direction.TopLeft.value],
			points[Direction.TopRight.value],
			points[Direction.BottomRight.value],
			points[Direction.BottomLeft.value],
		]

		return paint`
			<Polygon :ref=${this.outline}
				.points=${corners}
				.disabled=${true}
				.visible=${this.showEdges}
				.fill=${null}
				.stroke=${this.outlineStroke}
				.strokeWidth=${this.strokeWidth}
				.strokeOpacity=${this.strokeOpacity}
			/>
			${SIDES.map(d => this.renderEdge(d, points, cursors[d.value]))}
			${DIRECTIONS.map(d => this.renderHandle(d, points[d.value], cursors[d.value]))}
		`
	}

	/** Renders a transparent hit area along a projected side. */
	private renderEdge(direction: Direction, points: Point[], cursor: string): PaintCompiledTemplateResult {
		let a = points[direction.clockwiseNext.value]
		let b = points[direction.antiClockwiseNext.value]

		return paint`
			<Line :ref=${(line: Line | null) => this.register(line, direction)}
				.x1=${a.x} .y1=${a.y}
				.x2=${b.x} .y2=${b.y}
				.visible=${this.edgeHitSize > 0 && this.enabled(direction)}
				.cursor=${cursor}
				.stroke=${'transparent'}
				.strokeWidth=${this.edgeHitSize}
				.hitTestMode=${'stroke'}
			/>
		`
	}

	/** Centers the marker and its larger hit area independently in view pixels. */
	private renderHandle(direction: Direction, point: Point, cursor: string): PaintCompiledTemplateResult {
		let {x, y} = point
		let visible = this.showHandles && this.enabled(direction)
		let {hitSize, handleSize} = this

		return paint`
			<Rect :ref=${(hit: Rect | null) => this.register(hit, direction)}
				.visible=${visible}
				.transform=${Matrix.i().translateSelf(x - hitSize / 2, y - hitSize / 2)}
				.width=${hitSize} .height=${hitSize}
				.cursor=${cursor}
				.fill=${'transparent'}
				.hitTestMode=${'fill'}
			/>
			<Rect .disabled=${true}
				.visible=${visible}
				.transform=${Matrix.i().translateSelf(x - handleSize / 2, y - handleSize / 2)}
				.width=${handleSize} .height=${handleSize}
				.stroke=${this.handleStroke}
				.strokeWidth=${this.strokeWidth}
				.strokeOpacity=${this.strokeOpacity}
				.fill=${this.fill}
				.fillOpacity=${this.fillOpacity}
			/>
		`
	}

	/** Associates each stable hit target with its local direction. */
	private register(hit: PaintElement | null, direction: Direction) {
		if (hit) {
			this.directions.set(hit, direction)
		}
	}

	/** Returns whether the current mode allows resizing in this direction. */
	private enabled(direction: Direction): boolean {
		return this.mode === ResizeMode.CornersAndSides
			|| this.mode === ResizeMode.Corners && direction.beOblique
			|| this.mode === ResizeMode.Sides && direction.beStraight
			|| this.mode === ResizeMode.VerticalSides && direction.beVertical
			|| this.mode === ResizeMode.HorizontalSides && direction.beHorizontal
	}

	/** Returns the nearest resize cursor after projecting the local direction. */
	private cursorFor(direction: Direction): string {
		let vector = this.matrix.transformVector(direction.toVector())
		let angle = Math.round(Math.atan2(vector.y, vector.x) * 4 / Math.PI)
		
		return RESIZE_CURSORS[(angle + 4) % 4]
	}
}
