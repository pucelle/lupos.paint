import {ContentResource} from './content-resource'


/** Independent graphics used to modulate the consumer's opacity. */
export class Mask extends ContentResource {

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
