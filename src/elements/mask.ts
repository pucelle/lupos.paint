import {PaintResourceType} from '../core/paint-types'
import {ContentResource} from './content-resource'


/** Independent graphics used to modulate the consumer's opacity. */
export class Mask extends ContentResource {

	/** Built-in renderer type. */
	override get resourceType(): PaintResourceType {
		return PaintResourceType.Mask
	}

	/** Select luminance or just the alpha channel. */
	private _mode: 'alpha' | 'luminance' = 'luminance'

	get mode(): 'alpha' | 'luminance' {
		return this._mode
	}

	set mode(value: 'alpha' | 'luminance') {
		if (this._mode !== value) {
			this._mode = value
			this.invalidate()
		}
	}
}
