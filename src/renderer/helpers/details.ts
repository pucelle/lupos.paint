import type {Image, TextBlock} from '../../elements'


/** Overview blocks use measured geometry, independent of image loading and text runs. */
export function getDetailBlock(node: TextBlock | Image) {
	return {
		box: node.localBox,
		fill: node.isTextBlock() ? node.color : node.placeholder ?? '#bbb',
	}
}
