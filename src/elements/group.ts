import {applyMixins} from 'core'
import {DirectionalObject} from 'math'
import {defineElement, defineElementType, PaintGraphicElement, PaintGraphicMixin, PaintParentalElement} from '../core/base'
import {PaintGraphicData, PaintGroupData} from './types-data'
import {PaintElementType, PaintGraphicEvents, PaintReferenceProperties} from './types-element'


export interface PaintGroupElement<D extends PaintGroupData = PaintGroupData, E = any> extends PaintGraphicElement<D, E & PaintGraphicEvents> {}

export class PaintGroupElement<D extends PaintGroupData = PaintGroupData, E = any> extends PaintParentalElement<D, E & PaintGraphicEvents>
	implements Omit<PaintGroupData, 'tagName' | 'style' | 'children' | keyof PaintReferenceProperties>,
		PaintReferenceProperties
{
	
	/** Broadcasted margins from child layout and group elements. */
	readonly broadcastedMargins: DirectionalObject = new DirectionalObject()

	__init() {
		super.__init()
		PaintGraphicMixin.prototype.__init.call(this)
	}

	updatePlacement() {
		this.makeBroadcastedMargins()
		PaintGraphicMixin.prototype.updatePlacement.call(this)
	}

	applyLayoutSize(width: number | null, height: number | null) {
		for (let child of this.children) {
			if (!child.isGraphicType()) {
				continue
			}

			child.applyLayoutSize(width, height)
		}

		this.updateBoxes(true)
	}

	/** Collapse broadcasted margins from children. */
	protected makeBroadcastedMargins() {
		this.broadcastedMargins.reset()
		
		for (let child of this.children) {
			if (child.isLayoutType()) {
				if (!child.shouldCollapse() && child.broadcastMargins) {
					this.broadcastedMargins.collapse(child.marginObject)
				}
			}
			else if (child.isGroupType()) {
				this.broadcastedMargins.collapse(child.broadcastedMargins)
			}
		}
	}

	toJSON(): D {
		return {
			...PaintGraphicMixin.prototype.toJSON.call(this) as PaintGraphicData,
			tagName: 'group',
		} as D
	}
}


applyMixins(PaintGroupElement, PaintGraphicMixin)
defineElementType(PaintGroupElement, PaintElementType.Graphic | PaintElementType.Parent | PaintElementType.Group)
defineElement('group', PaintGroupElement)
