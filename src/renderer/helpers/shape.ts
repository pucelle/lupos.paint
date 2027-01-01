import type {MatrixLike} from 'ff-kit'
import type {Shape, ShapePath} from '../../elements'
import {getRenderScale} from './bounding-box'


/** Keep the current reveal and scale-dependent geometry consistent across targets. */
export function getShapeRenderPath(shape: Shape, view: MatrixLike, transform?: MatrixLike): ShapePath {
	if (!shape.isPath()) {
		return shape.getPath()
	}

	let scale = shape.isTapered() ? getRenderScale(transform ?? shape.worldTransform.preMultiply(view)) : 1
	return shape.getRenderPath(scale)
}
