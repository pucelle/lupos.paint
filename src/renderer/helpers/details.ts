import type {Box} from 'ff-kit'
import type {Image, TextBlock} from '../../elements'


/** Get text block or image the box and fill info. */
export function getDetailBlock(node: TextBlock | Image): {box: Readonly<Box> | null; fill: string} {
	return {
		box: node.localBox,
		fill: node.isTextBlock() ? node.color : node.placeholder ?? '#bbb',
	}
}
