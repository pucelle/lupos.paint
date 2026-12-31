import type {Box, Matrix} from 'ff-kit'
import type {PerFrameTransitionEasingName} from 'lupos'
import type {LayoutSpacing} from '../../core'


/** Represents the navigation settings for a single view. */
export interface ViewerOptions {

	/** The minimum zoom factor. Defaults to `0.1`. */
	minZoom?: number

	/** The maximum zoom factor. Defaults to `10`. */
	maxZoom?: number

	/** The multiplier for a discrete zoom step. Values at or below `1` use `1.25`. */
	zoomStep?: number

	/** Whether discrete zooms snap to nearby integer or reciprocal levels. Defaults to `true`. */
	zoomRounded?: boolean

	/** The insets used for fitting, centering and constraining the viewport. */
	padding?: LayoutSpacing

	/** Whether to keep at least one logical pixel of the scene in view. Defaults to `true`. */
	limitViewRange?: boolean

	/** The default wheel action. Ctrl or Meta swaps zoom and scroll. Defaults to `zoom`. */
	wheelTo?: 'zoom' | 'scroll' | 'none'

	/** The mouse button used for panning. Defaults to `left`. */
	panButton?: 'left' | 'middle' | 'right' | 'none'

	/** The camera animation settings. Set to `false` for immediate navigation. */
	transition?: false | {

		/** The animation duration in milliseconds. Defaults to `180`. */
		duration?: number,

		/** The delay before playback in milliseconds. Defaults to `0`. */
		delay?: number,

		/** The easing curve. Defaults to `ease-out-cubic`. */
		easing?: PerFrameTransitionEasingName
	}

	/** Whether a pan continues after release. Defaults to `true`. */
	inertia?: boolean

	/** The easing curve for inertial movement. Defaults to `ease-out-cubic`. */
	inertialEasing?: PerFrameTransitionEasingName

	/** The deceleration in logical pixels per squared millisecond. Defaults to `0.003`. */
	inertialAcceleration?: number
}


/** Represents the options for fitting or centering scene content. */
export interface ViewPositionOptions {

	/** The additional scene bounds to reveal in the same movement. */
	ensureVisible?: Box

	/** Whether to align oversized bounds to the leading edge when centering. */
	ensureTopLeft?: boolean

	/** The maximum zoom for this fit command, subject to the global zoom limits. */
	maxZoom?: number
}


/** Represents the lifetime of a layout anchor. */
export interface ViewerAnchorOptions {

	/** The release policy. Defaults to `transition`, which waits for motion on the anchored path. */
	duration?: 'layout' | 'transition' | 'manual'
}


/** Represents camera events emitted by a single viewer. */
export interface ViewerEvents {

	/** Fired when a new camera transform is presented, with the displayed and target matrices. */
	'view-updated'(current: Readonly<Matrix>, target: Readonly<Matrix>): void

	/** Fired when an animation or interactive camera movement begins. */
	'view-transition-started'(): void

	/** Fired after the final transform of a camera movement has been presented. */
	'view-transition-ended'(): void

	/** Fired when the last presented change settles with no further camera movement pending. */
	'view-update-ended'(matrix: Readonly<Matrix>): void
}
