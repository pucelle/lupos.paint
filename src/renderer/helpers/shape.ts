import type {MatrixLike} from 'ff-kit'
import {Line} from '../../elements/curves/line'
import type {Shape, ShapePath} from '../../elements'
import {getRenderScale} from './bounding-box'


/** Both renderers must fall back for edited, reshaped or partially revealed geometry. */
export function canDrawLine(shape: Shape): shape is Line {
	return Line.canDrawEndpoints(shape)
}


/** Tapered strokes are filled outlines with caps, joins and dash intervals baked in. */
export function isTapered(shape: Shape): boolean {
	return shape.isPath() && !!shape.reshape?.gradientStroking
}


/** Keep the current reveal and scale-dependent geometry consistent across targets. */
export function getShapeRenderPath(shape: Shape, view: MatrixLike, transform?: MatrixLike): ShapePath {
	if (!shape.isPath()) {
		return shape.getPath()
	}

	let scale = isTapered(shape) ? getRenderScale(transform ?? shape.worldTransform.preMultiply(view)) : 1
	return shape.getRenderPath(scale)
}
