import {paint, type PaintCompiledTemplateResult} from 'lupos.paint'
import {Box, Matrix, ObjectUtils} from 'ff-kit'
import {PaintComponent} from '../../core'
import {Rect, type PaintSource} from '../../elements'


/** Represents the appearance of a selection rectangle. */
export interface SelectionRectOptions {

	/** The border color. */
	stroke?: string

	/** The border width in scene units. */
	strokeWidth?: number

	/** The opacity of the border. */
	strokeOpacity?: number

	/** The interior color. */
	fill?: string

	/** The opacity of the interior. */
	fillOpacity?: number
}


/** The visual settings accepted from a selection controller. */
const RECT_OPTION_KEYS: (keyof SelectionRectOptions)[] = [
	'stroke',
	'strokeWidth',
	'strokeOpacity',
	'fill',
	'fillOpacity',
]


/** Represents a passive selection rectangle in scene coordinates. */
export class SelectionRect extends PaintComponent {

	/** The rendered rectangle while the component is connected. */
	outline: Rect | null = null

	/** The width of the selected region in scene units. */
	width = 0

	/** The height of the selected region in scene units. */
	height = 0

	/** The border paint. */
	stroke: PaintSource = '#3986ff'

	/** The border width in scene units. */
	strokeWidth = 1

	/** The opacity of the border. */
	strokeOpacity = 1

	/** The interior paint. */
	fill: PaintSource = '#3986ff'

	/** The opacity of the interior. */
	fillOpacity = 0.15

	/** Creates a passive rectangle with the supplied border and fill styles. */
	constructor(options?: SelectionRectOptions) {
		super()
		this.disabled = true

		if (options) {
			this.configure(options)
		}
	}

	/** Renders the selected region without intercepting pointer input. */
	protected override render(): PaintCompiledTemplateResult {
		return paint`
			<Rect :ref=${this.outline}
				.width=${this.width}
				.height=${this.height}
				.stroke=${this.stroke}
				.strokeWidth=${this.strokeWidth}
				.strokeOpacity=${this.strokeOpacity}
				.fill=${this.fill}
				.fillOpacity=${this.fillOpacity}
			/>
		`
	}

	/** Applies the supplied styles and preserves omitted settings. */
	configure(options: SelectionRectOptions) {
		ObjectUtils.assignWithKeys(this, options, RECT_OPTION_KEYS)
		this.willUpdate()
	}

	/** Moves and sizes the rectangle to match the selected region. */
	updateBox(box: Readonly<Box>) {
		this.transform = Matrix.i().translateSelf(box.x, box.y)
		this.width = box.width
		this.height = box.height
	}
}
