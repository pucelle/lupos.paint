import type {MatrixLike} from 'ff-kit'
import type {Shape} from '../../elements'
import {getRenderScale} from './bounding-box'


/** Tapered strokes are filled outlines with caps, joins and dash intervals baked in. */
export function isTapered(shape: Shape) {
	return shape.isPath() && !!shape.reshape?.gradientStroking
}


/** Keep the current reveal and scale-dependent geometry consistent across targets. */
export function getShapeRenderPath(shape: Shape, view: MatrixLike) {
	return shape.isPath()
		? shape.getRenderPath(getRenderScale(shape.worldTransform.preMultiply(view)))
		: shape.getPath()
}
