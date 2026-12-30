import {trackGetOne} from 'lupos'
import {LayoutAxis, LayoutConstraints} from '../../core/layout-types'
import {PaintElementType} from '../../core/paint-types'
import {Box, NumberUtils} from 'ff-kit'
import {CurvePath} from '../../geometry'
import {PaintSource, Shape} from './shape'
import {NotificationKey} from '../../core/notification-keys'


/** A filled rectangle with its origin at the top left. */
export class Rect extends Shape<CurvePath> {

	static {
		this.defineElementType(PaintElementType.Rect)
	}

	/** Width in scene units before transforms. */
	private rectWidth: number

	/** Height in scene units before transforms. */
	private rectHeight: number

	constructor(width = 0, height = 0, fill: PaintSource = 'black') {
		super(fill)
		this.rectWidth = width
		this.rectHeight = height
	}

	/** Intrinsic width. */
	get width(): number {
		this.trackGeometry()
		return this.rectWidth
	}

	set width(value: number) {
		if (value !== this.rectWidth) {
			this.rectWidth = value
			this.invalidateGeometry()
		}
	}

	/** Intrinsic height. */
	get height(): number {
		this.trackGeometry()
		return this.rectHeight
	}

	set height(value: number) {
		if (value !== this.rectHeight) {
			this.rectHeight = value
			this.invalidateGeometry()
		}
	}

	/** Both dimensions accept exact allocations without modifying authored geometry. */
	override get layoutAxes(): LayoutAxis {
		return LayoutAxis.Both
	}

	/** Width used by the path and native renderers. */
	get actualWidth(): number {
		trackGetOne(this, NotificationKey.LocalBox)
		return this.allocatedWidth ?? (this.attached ? this.rectWidth : this.width)
	}

	/** Height used by the path and native renderers. */
	get actualHeight(): number {
		trackGetOne(this, NotificationKey.LocalBox)
		return this.allocatedHeight ?? (this.attached ? this.rectHeight : this.height)
	}

	/** Speculative measurement must leave the displayed path intact. */
	protected override measureConstrained(limits: LayoutConstraints): Box {
		return new Box(0, 0, limits.constrainWidth(this.width), limits.constrainHeight(this.height))
	}

	/** @internal Change only the rendered geometry when the allocated dimensions change. */
	override $setLayoutSize(width: number | null, height: number | null) {
		let changed = (this.allocatedWidth ?? this.rectWidth) !== (width ?? this.rectWidth)
			|| (this.allocatedHeight ?? this.rectHeight) !== (height ?? this.rectHeight)

		super.$setLayoutSize(width, height)

		if (changed) {
			this.invalidateRenderGeometry()
		}
	}

	/** @internal A move to a plain group restores authored dimensions. */
	override $resetLayout() {
		this.$setLayoutSize(null, null)
		super.$resetLayout()
	}

	/** Horizontal corner radius. */
	private _rx: number = 0

	get rx(): number {
		this.trackGeometry()
		return this._rx
	}

	set rx(value: number) {
		if (this._rx !== value) {
			this._rx = value
			this.invalidateGeometry()
		}
	}

	/** Vertical corner radius. */
	private _ry: number = 0

	get ry(): number {
		this.trackGeometry()
		return this._ry
	}

	set ry(value: number) {
		if (this._ry !== value) {
			this._ry = value
			this.invalidateGeometry()
		}
	}

	/** Share radius normalization between the curve and native drawing backends. */
	get cornerRadii(): {rx: number; ry: number} {
		this.trackGeometry()
		
		let rx = NumberUtils.clamp(this.rx || this.ry, 0, this.actualWidth / 2)
		let ry = NumberUtils.clamp(this.ry || this.rx, 0, this.actualHeight / 2)
		
		return rx && ry ? {rx, ry} : {rx: 0, ry: 0}
	}

	/** Round corners using at most half of either edge. */
	protected override createPath(): CurvePath {
		let path = new CurvePath()
		let {actualWidth: width, actualHeight: height} = this
		let {rx, ry} = this.cornerRadii

		if (rx && ry) {
			path.moveTo(rx, 0)
			path.lineTo(width - rx, 0)
			path.ellipseTo(width, ry, rx, ry, 0, 0, 1)
			path.lineTo(width, height - ry)
			path.ellipseTo(width - rx, height, rx, ry, 0, 0, 1)
			path.lineTo(rx, height)
			path.ellipseTo(0, height - ry, rx, ry, 0, 0, 1)
			path.lineTo(0, ry)
			path.ellipseTo(rx, 0, rx, ry, 0, 0, 1)
		}
		else {
			path.moveTo(0, 0)
			path.lineTo(width, 0)
			path.lineTo(width, height)
			path.lineTo(0, height)
		}

		path.closePath()
		return path
	}

	/** Natural bounds in local coordinates. */
	protected override measure(): Box {
		return new Box(0, 0, this.width, this.height)
	}
}
