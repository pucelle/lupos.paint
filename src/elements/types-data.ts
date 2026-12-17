import {CurveData} from '../geometry'


/** Bundle of all paint data structure. */
export type PaintData = PaintPaperData | PaintGroupData | PaintPathData | PaintTextData
	| PaintImageData | PaintCommentData | PaintControlData | PaintTemplateData | PaintRichTextData
	| PaintMaskData | PaintClipPathData | PaintLinearGradientData | PaintRadialGradientData
	| PaintPatternData

/** 
 * Additional data properties.
 * These properties will not be passed to renderers.
 */
export interface PaintBaseData {
	
	/** User specified id. */
	id: string

	/** Tag name of each paint element type. */
	readonly tagName: string
}

/** Data that can have any space. */
export interface PaintTransformableData extends PaintBaseData {

	/** Whether disabled, disabled elements can't capture mouse events. */
	disabled: boolean

	/** Whether hidden, hidden elements is not visible. */
	hidden: boolean
	
	/** 
	 * Transform matrix that will apply to local coordinates.
	 * Same with CSS transform, it only affects rendering, not layout.
	 * Normally use it to apply transform transition.
	 */
	transform: MatrixData

	/** Opacity, `0~1`, default value is `1`. */
	opacity: number
}

/** Data that can be rendered. */
export interface PaintGraphicData extends PaintTransformableData {

	/** Mask element uid. */
	mask: number | undefined

	/** Clip path uid. */
	clipPath: number | undefined
	
	/** Gradient / pattern uid. */
	strokeBy: number | undefined
	
	/** Gradient / pattern uid. */
	fillBy: number | undefined

	/** Style data. */
	style: PaintGraphicStyleData
}

/** That can contain children contents. */
export interface PaintParentData extends PaintBaseData {
	children?: PaintData[]
}

/** Paper data. */
export interface PaintPaperData extends PaintParentData {
	tagName: 'paper'
}

/** Comment data. */
export interface PaintCommentData extends PaintBaseData {
	tagName: 'comment'
	text: string
}

/** Control data. */
export interface PaintControlData extends PaintBaseData {
	tagName: 'control'
}

/** Template data. */
export interface PaintTemplateData extends PaintParentData {
	tagName: 'template'
}

/** Group data, Can also be used as a component container. */
export interface PaintGroupData extends PaintParentData, PaintGraphicData {
	tagName: 'group'
}

/** Path data. */
export interface PaintPathData extends PaintGraphicData {
	tagName: 'path'
	path: ReadonlyArray<CurveData>
	style: PaintPathStyleData
}

/** Image data. */
export interface PaintImageData extends PaintGraphicData {
	tagName: 'image'
	url: string
	x: number
	y: number
	width: number
	height: number
	style: PaintImageStyleData
}

/** Single text line data. */
export interface PaintTextData extends PaintGraphicData {
	tagName: 'text'
	text: string
	x: number
	y: number
	width: number
	height: number
	style: PaintTextStyleData
}

/** Render HTML content in a render system. */
export interface PaintRichTextData extends PaintGraphicData {
	tagName: 'rich-text'
	x: number
	y: number
	width: number
	height: number
	style: PaintTextStyleData
	pieces: ReadonlyArray<PaintRichTextPieceData>
}

/** Rich Text piece. */
export interface PaintRichTextPieceData {
	text: string
	x: number
	y: number
	width: number
	style: Partial<PaintTextInlineStyleData>
}

/** Mask data. */
export interface PaintMaskData extends PaintParentData {
	tagName: 'mask'
}

/** Clip Path data. */
export interface PaintClipPathData extends PaintBaseData {
	tagName: 'clip-path'
	path: ReadonlyArray<CurveData>
	style: PaintClipPathStyleData
}

/** Linear Gradient data. */
export interface PaintLinearGradientData extends PaintBaseData {
	tagName: 'linear-gradient'

	/** Start coordinate x, number type. */
	x1: number

	/** Start coordinate y, number type. */
	y1: number

	/** End coordinate x, number type. */
	x2: number

	/** End coordinate y, number type. */
	y2: number

	/** Color stop list. */
	colorStops: ReadonlyArray<PaintGradientColorStopData>
}

/** Radial Gradient style. */
export interface PaintRadialGradientData extends PaintBaseData {
	tagName: 'radial-gradient'

	/** X coordinate of radial gradient range center, number type. */
	cx: number

	/** Y coordinate of radial gradient range center, number type. */
	cy: number

	/** Radius of radial gradient range center, number type. */
	r: number

	/** X coordinate of the start circle of the radial gradient. */
	fx: number

	/** Y coordinate of the start circle of the radial gradient. */
	fy: number

	/** Radial gradient  range center x coordinate, number type. */
	fr: number

	/** Color stop list. */
	colorStops: ReadonlyArray<PaintGradientColorStopData>
}

/** Gradient color stop. */
export interface PaintGradientColorStopData {

	/** Stop color. */
	color: string

	/** Stop opacity, be `1` if not specifed. */
	opacity?: number

	/** Stop offset, number type betweens `0~1`. */
	offset: number
}

/** Pattern data. */
export interface PaintPatternData extends PaintParentData {
	tagName: 'pattern'

	/** X coordinate shift of the pattern tile. Number or percentage. */
	x: number | string
	
	/** Y coordinate shift of the pattern tile. Number or percentage. */
	y: number | string

	/** Width of the pattern tile. Number or percentage. */
	width: number | string

	/** Height of the pattern tile. Number or percentage. */
	height: number | string
}



//// Style part.

/** Infer type of style property. */
export type InferStyle<D> = D extends {style?: infer S} ? S : any

/** Paper style data. */
export interface PaintPaperStyleData {

	/** Cursor type. */
	cursor?: CursorType
}

/** Cursor types. */
export type CursorType = 'auto' | 'crosshair' | 'default' | 'pointer' | 'moved' | 'text' | 'wait' | 'help' | 'grab' | 'grabbing'
	| 'e-resize' | 'n-resize' | 's-resize' | 'w-resize' | ''
	| 'ne-resize' | 'nw-resize' | 'se-resize' | 'sw-resize'
	| 'ew-resize' | 'ns-resize' | 'nesw-resize' | 'nwse-resize'

/** Clip path style data. */
export interface PaintClipPathStyleData {

	/** Fill rule. */
	fillRule?: 'nonzero' | 'evenodd'
}

/** Image style data. */
export interface PaintImageStyleData extends PaintGraphicStyleData {

	/** For placeholder before image loaded. */
	fillColor?: string

	/** For placeholder before image loaded. */
	fillOpacity?: string
}


/** Global style. */
export interface PaintGraphicStyleData {

	/** Cursor type. */
	cursor?: CursorType

	/** Like `z-index` to determine the paint order in siblings. */
	paintOrder?: number

	/** Fill rule. */
	fillRule?: 'nonzero' | 'evenodd'
}

/** Path style data. */
export interface PaintPathStyleData extends PaintGraphicStyleData, PaintStrokeStyleData, PaintFillStyleData {}

/** Style stroke data. */
export interface PaintStrokeStyleData {

	/** Stroke color. */
	strokeColor?: string

	/** Stroke opacity. */
	strokeOpacity?: number

	/** Stroke alignment, default value is `center`. */
	//strokeAlignment?: 'center' | 'inside' | 'outside'

	/** Stroke width. */
	strokeWidth?: number

	/** Default value is `butt`. */
	strokeLineCap?: 'butt' | 'round' | 'square'

	/** Default value is `miter`. */
	strokeLineJoin?: 'bevel' | 'round' | 'miter'

	/** Miter limit rate for `miter` line join type, Default value is `10`. */
	strokeMiterLimit?: number
	
	/** Stroke dash array. */
	strokeDashArray?: ReadonlyArray<number>

	/** Stroke dash offset. */
	strokeDashOffset?: number
}

/** Style filling data. */
export interface PaintFillStyleData {

	/** Fill color. */
	fillColor?: string

	/** Fill opacity. */
	fillOpacity?: number

	/** Fill rule. */
	fillRule?: 'nonzero' | 'evenodd'
}

/** Text style. */
export interface PaintTextStyleData extends PaintGraphicStyleData, PaintStrokeStyleData, PaintFillStyleData, PaintTextBlockStyleData {}

/** Text style. */
export interface PaintTextBlockStyleData extends PaintTextInlineStyleData {

	/** Text alignment. */
	textAlign?: 'left' | 'center' | 'right' | 'left-justify' | 'center-justify' | 'right-justify'

	/** Text baseline. */
	textBaseline?: 'baseline' | 'top' | 'bottom' | 'middle' | 'alphabetic' | 'ideographic' | 'hanging'

	/** Text writting direction. */
	direction?: 'ltr' | 'rtl'
}

/** Inline text style data. */
export interface PaintTextInlineStyleData {

	/** Text line height, for only multiple lines. */
	lineHeight?: number

	/** Text line spacing. */
	letterSpacing?: number

	/** Text decoration type. */
	textDecorationLine?: TextDecorationLine | TextDecorationLine[]

	/** Text decoration style. uses `solid` by default. */
	textDecorationStyle?: TextDecorationStyle | TextDecorationStyle[]

	/** Text decoration color. uses text color by default. */
	textDecorationColor?: string

	/** Font family. */
	fontFamily?: string

	/** Font style. */
	fontStyle?: 'normal' | 'italic' | 'oblique'

	/** Font weight. */
	fontWeight?: 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 'normal' | 'bold' | 'bolder' | 'lighter'

	/** Font size. */
	fontSize?: number
}

export type TextDecorationLine = 'underline' | 'overline' | 'line-through'
export type TextDecorationStyle = 'solid' | 'double' | 'dotted' | 'dashed' | 'wavy'



//// Filter part.

/** Filter types. */
export type PaintFilterStyleData = PaintFilterStyleBlurData | PaintFilterStyleDropShadowData

/** Blur filter data. */
export interface PaintFilterStyleBlurData {
	type: 'blur'
	value: number
}

/** Drop shadow filter data. */
export interface PaintFilterStyleDropShadowData {
	type: 'dropShadow'
	offsetX: number
	offsetY: number
	blurRadius: number
	color: string
}
