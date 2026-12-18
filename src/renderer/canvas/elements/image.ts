import type {Image} from '../../../elements'


/** The element owns decoding. Crop the source for cover and center the destination for contain. */
export function paintImage(context: CanvasRenderingContext2D, image: Image) {
	let box = image.localBox
	if (!box || box.width <= 0 || box.height <= 0) {
		return
	}

	let {x, y, width, height} = box
	let source = image.source
	
	if (!source) {
		if (image.placeholder) {
			context.fillStyle = image.placeholder
			context.fillRect(x, y, width, height)
		}
		return
	}

	let w = source.naturalWidth
	let h = source.naturalHeight

	if (image.fit === 'fill') {
		context.drawImage(source, x, y, width, height)
	}
	else if (image.fit === 'contain') {
		let scale = Math.min(width / w, height / h)
		let dw = w * scale
		let dh = h * scale
		context.drawImage(source, x + (width - dw) / 2, y + (height - dh) / 2, dw, dh)
	}
	else {
		let scale = Math.max(width / w, height / h)
		let sw = width / scale
		let sh = height / scale
		context.drawImage(source, (w - sw) / 2, (h - sh) / 2, sw, sh, x, y, width, height)
	}
}
