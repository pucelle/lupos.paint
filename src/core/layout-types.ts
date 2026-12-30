import {NumberUtils} from 'ff-kit'


/** Natural content dimensions before an allocation by the parent. */
export interface IntrinsicSizes {

	/** Minimum content width. */
	readonly minWidth: number

	/** Preferred width without soft wrapping. */
	readonly maxWidth: number

	/** Smallest useful height. */
	readonly minHeight: number

	/** Natural vertical limit. */
	readonly maxHeight: number
}


/** Dimensions that can respond to parent allocations. */
export enum LayoutAxis {

	/** Fixed geometry. */
	None = 0,

	/** Horizontal allocation. */
	Width = 1,

	/** Vertical allocation. */
	Height = 2,

	/** Both axes. */
	Both = Width | Height,
}


/** Independent size limits for one measurement. Equal limits request an exact dimension. */
export class LayoutConstraints implements IntrinsicSizes {

	/** Null leaves the corresponding axis unconstrained. */
	static exact(width: number | null, height: number | null): LayoutConstraints {
		return new LayoutConstraints(width ?? 0, width ?? Infinity, height ?? 0, height ?? Infinity)
	}

	/** Smallest allowed width. */
	readonly minWidth: number

	/** Largest allowed width. */
	readonly maxWidth: number

	/** Smallest allowed height. */
	readonly minHeight: number

	/** Largest allowed height. */
	readonly maxHeight: number

	constructor(minWidth = 0, maxWidth = Infinity, minHeight = 0, maxHeight = Infinity) {
		this.minWidth = Math.max(0, minWidth)
		this.maxWidth = Math.max(this.minWidth, maxWidth)
		this.minHeight = Math.max(0, minHeight)
		this.maxHeight = Math.max(this.minHeight, maxHeight)
	}

	/** Whether width is known before measuring content. */
	get hasDefiniteWidth(): boolean {
		return this.minWidth === this.maxWidth
	}

	/** Whether height is known before measuring content. */
	get hasDefiniteHeight(): boolean {
		return this.minHeight === this.maxHeight
	}

	/** Resolve the horizontal limits. */
	constrainWidth(width: number): number {
		return NumberUtils.clamp(width, this.minWidth, this.maxWidth)
	}

	/** Resolve the vertical limits. */
	constrainHeight(height: number): number {
		return NumberUtils.clamp(height, this.minHeight, this.maxHeight)
	}

	/** Compare actual limits independently of object identity. */
	equals(other: IntrinsicSizes): boolean {
		return this.minWidth === other.minWidth && this.maxWidth === other.maxWidth
			&& this.minHeight === other.minHeight && this.maxHeight === other.maxHeight
	}
}
