/** Convert sRGB mask pixels to coverage, preserving their original alpha. */
export function applyLuminance(context: CanvasRenderingContext2D) {
	let {width, height} = context.canvas
	let image = context.getImageData(0, 0, width, height)
	let pixels = image.data

	for (let i = 0; i < pixels.length; i += 4) {
		let luminance = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]
		pixels[i + 3] *= luminance / 255
	}

	context.putImageData(image, 0, 0)
}
