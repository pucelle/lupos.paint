import {PaintElementType} from '../core/paint-types'
import {Box, SourceUtils, WeakFirstPairKeysMap} from 'ff-kit'
import {LayoutAxis, LayoutConstraints, PaintDirty, PaintGraphic} from '../core'


/** Supply a browser decoder or a host-specific implementation. */
export type ImageLoader = (src: string) => Promise<HTMLImageElement>

/** How the decoded image is mapped to the layout box. */
export type ImageFit = 'fill' | 'contain' | 'cover'

/** Only the current, connected request can fire an event. */
export interface ImageEvents {

	/** The decoded image became available. */
	load: (image: HTMLImageElement) => void

	/** The current source could not be decoded. */
	error: (error: unknown) => void
}

/** One in-flight or decoded source per loader and URL while referenced. */
interface ImageRequest {

	/** Number of mounted consumers. */
	users: number

	/** Browser decode shared across elements, scenes and renderers. */
	promise: Promise<HTMLImageElement>
}


/** Different hosts can resolve the same URL to different images. */
const IMAGE_REQUEST_SOURCES = new WeakFirstPairKeysMap<ImageLoader, string, ImageRequest>()


/** A bitmap with optional explicit dimensions and automatic intrinsic sizing. */
export class Image extends PaintGraphic<ImageEvents> {

	static {
		this.defineElementType(PaintElementType.Image)
	}

	/** Current authored URL. */
	private url: string

	/** Decode implementation for this element. */
	private loader: ImageLoader

	/** Current request identity, cleared on replacement and removal. */
	private request: ImageRequest | null = null

	/** Resolve stale requests immediately without waiting for network completion. */
	private ready: PromiseWithResolvers<boolean> | null = null

	/** Decoded pixels. Native rendering handles remain renderer-owned. */
	private decoded: HTMLImageElement | null = null

	/** Last failure for the current URL. */
	private failure: unknown = null

	constructor(src = '', width: number | null = null, height: number | null = null, loader: ImageLoader = SourceUtils.loadImage) {
		super()
		this.url = src
		this.width = width
		this.height = height
		this.loader = loader
	}

	/** Replace the source, retaining explicit dimensions during decoding. */
	get src(): string {
		return this.url
	}

	set src(value: string) {
		if (this.url !== value) {
			this.release()
			this.url = value
			this.load()
			this.sourceChanged()
		}
	}

	/** Requested width or null for automatic sizing. */
	private _width: number | null = null

	get width(): number | null {
		return this._width
	}

	set width(value: number | null) {
		if (this._width !== value) {
			this._width = value
			this.invalidate(PaintDirty.Geometry)
		}
	}

	/** Requested height or null for automatic sizing. */
	private _height: number | null = null

	get height(): number | null {
		return this._height
	}

	set height(value: number | null) {
		if (this._height !== value) {
			this._height = value
			this.invalidate(PaintDirty.Geometry)
		}
	}

	/** Scale and crop within the destination box. */
	private _fit: ImageFit = 'fill'

	get fit(): ImageFit {
		return this._fit
	}

	set fit(value: ImageFit) {
		if (this._fit !== value) {
			this._fit = value
			this.invalidatePaint()
		}
	}

	/** Optional color before decoding or after an error. */
	private _placeholder: string | null = null

	get placeholder(): string | null {
		return this._placeholder
	}

	set placeholder(value: string | null) {
		if (this._placeholder !== value) {
			this._placeholder = value
			this.invalidatePaint()
		}
	}

	/** Data shared by the current drawing targets. */
	get source(): HTMLImageElement | null {
		return this.decoded
	}

	/** True only after the current source has decoded. */
	get loaded(): boolean {
		return this.decoded !== null
	}

	/** Decode failure, if any. */
	get error(): unknown {
		return this.failure
	}

	/** Width before fitting. */
	get naturalWidth(): number {
		return this.decoded?.naturalWidth ?? 0
	}

	/** Height before fitting. */
	get naturalHeight(): number {
		return this.decoded?.naturalHeight ?? 0
	}

	/** False for unavailable, superseded, disconnected or failed requests. */
	untilLoaded(): Promise<boolean> {
		return this.ready?.promise ?? Promise.resolve(this.loaded)
	}

	/** Load only for a live scene, including resource scenes. */
	protected override onAttach() {
		super.onAttach()
		this.load()
	}

	/** Discard decoded data once no mounted consumer holds this URL. */
	protected override onDetach() {
		this.release()
		super.onDetach()
	}

	/** Share the promise without letting a previous request overwrite a newer one. */
	private load() {
		if (!this.attached || !this.url) {
			return
		}

		let loader = this.loader
		let url = this.url
		let request = IMAGE_REQUEST_SOURCES.get(loader, url)
		if (!request) {
			let promise = Promise.resolve().then(() => this.loader(url))
			request = {users: 0, promise}
			IMAGE_REQUEST_SOURCES.set(loader, url, request)
		}

		request.users++
		this.request = request
		let ready = this.ready = Promise.withResolvers<boolean>()
		request.promise.then(image => {
			if (this.ready === ready) {
				this.decoded = image
				this.sourceChanged()
				ready.resolve(true)
				this.fire('load', image)
			}
		}, error => {
			if (this.ready === ready) {
				if (IMAGE_REQUEST_SOURCES.get(loader, url) === request) {
					IMAGE_REQUEST_SOURCES.delete(loader, url)
				}

				this.failure = error
				this.invalidatePaint()
				ready.resolve(false)
				this.fire('error', error)
			}
		})
	}

	/** A new source affects layout only if at least one dimension is automatic. */
	private sourceChanged() {
		let auto = this.width === null || this.height === null
		this.invalidate(auto ? PaintDirty.Geometry : PaintDirty.Style)
	}

	/** Stop listening even if another element still needs the pending request. */
	private release() {
		if (this.request && --this.request.users === 0 && IMAGE_REQUEST_SOURCES.get(this.loader, this.url) === this.request) {
			IMAGE_REQUEST_SOURCES.delete(this.loader, this.url)
		}

		this.ready?.resolve(false)
		this.ready = null
		this.request = null
		this.decoded = null
		this.failure = null
	}

	/** Both dimensions may be assigned independently of the decoded image. */
	override get layoutAxes(): LayoutAxis {
		return LayoutAxis.Both
	}

	/** Images can shrink below their preferred dimensions. */
	protected override measureIntrinsic(): {minWidth: number; minHeight: number; maxWidth: number; maxHeight: number} {
		return {...super.measureIntrinsic(), minWidth: 0, minHeight: 0}
	}

	/** A single definite axis may determine the other automatic dimension. */
	protected override measureConstrained(limits: LayoutConstraints): Box {
		let natural = this.measuredBox!
		let width = limits.constrainWidth(natural.width)
		let height = limits.constrainHeight(natural.height)
		let ratio = this.naturalWidth / this.naturalHeight || natural.width / natural.height

		if (ratio && Number.isFinite(ratio)) {
			if (this.height === null && (limits.hasDefiniteWidth || width < natural.width)) {
				height = limits.constrainHeight(width / ratio)
			}

			if (this.width === null && (limits.hasDefiniteHeight || height < natural.height)) {
				width = limits.constrainWidth(height * ratio)
			}
		}

		return new Box(0, 0, width, height)
	}

	/** Preserve the natural aspect ratio when only one dimension is supplied. */
	protected override measure(): Box {
		let ratio = this.naturalWidth / this.naturalHeight
		let width = this.width ?? (this.height !== null && ratio ? this.height * ratio : this.naturalWidth)
		let height = this.height ?? (this.width !== null && ratio ? this.width / ratio : this.naturalHeight)
		return new Box(0, 0, width, height)
	}

	/** Source crop and destination coordinates for the renderer's drawImage operation. */
	get placement(): {source: Box; destination: Box} | null {
		let box = this.localBox
		if (!box || !this.loaded || !box.width || !box.height || !this.naturalWidth || !this.naturalHeight) {
			return null
		}

		let source = new Box(0, 0, this.naturalWidth, this.naturalHeight)
		let destination = box.clone()
		let sx = box.width / source.width
		let sy = box.height / source.height
		if (this.fit === 'contain') {
			let scale = Math.min(sx, sy)
			destination = centered(source.width * scale, source.height * scale, box.width, box.height)
		}
		else if (this.fit === 'cover') {
			let scale = Math.max(sx, sy)
			source = centered(box.width / scale, box.height / scale, source.width, source.height)
		}

		return {source, destination}
	}
}


/** Center an image or crop rectangle within its available area. */
function centered(width: number, height: number, outerWidth: number, outerHeight: number): Box {
	return new Box((outerWidth - width) / 2, (outerHeight - height) / 2, width, height)
}
