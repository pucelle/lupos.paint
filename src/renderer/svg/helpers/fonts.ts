import {SourceUtils} from 'ff-kit'
import {createSVG} from './attributes'


/** Inline faces because an SVG decoded as an image cannot use the page's web fonts. */
export async function embedFonts(svg: SVGSVGElement, defs: SVGDefsElement, fontCSS?: string) {
	let doc = svg.ownerDocument
	let families = new Map<string, Set<number>>()

	for (let run of svg.querySelectorAll('tspan[font-family]')) {
		for (let family of run.getAttribute('font-family')!.split(',')) {
			let name = familyName(family)
			let codes = families.get(name)
			if (!codes) {
				families.set(name, codes = new Set())
			}

			for (let char of run.textContent ?? '') {
				codes.add(char.codePointAt(0)!)
			}
		}
	}

	if (!families.size) {
		return
	}

	let sheets = [...doc.styleSheets, ...doc.adoptedStyleSheets ?? []]
	if (fontCSS) {
		let Sheet = doc.defaultView?.CSSStyleSheet ?? CSSStyleSheet
		let extra = new Sheet()
		extra.replaceSync(fontCSS)
		sheets.push(extra)
	}

	let loaded = new Map<string, Promise<string>>()
	let faces: Promise<string>[] = []
	let seen = new Set<CSSStyleSheet>()

	for (let sheet of sheets) {
		for (let rule of fontRules(sheet, seen)) {
			let style = rule.style
			let codes = families.get(familyName(style.getPropertyValue('font-family')))
			if (codes && coversText(style.getPropertyValue('unicode-range'), codes)) {
				let base = rule.parentStyleSheet?.href ?? doc.baseURI
				faces.push(inlineSources(rule.cssText, base, loaded))
			}
		}
	}

	if (faces.length) {
		let el = createSVG(defs, 'style')
		el.textContent = (await Promise.all(faces)).join('\n')
		defs.appendChild(el)
	}
}


/** CSSOM may quote family names even when the original run did not. */
function familyName(value: string): string {
	return value.trim().replace(/^['"]|['"]$/g, '').toLowerCase()
}


/** Avoid downloading unrelated subsets of large multilingual font families. */
function coversText(ranges: string, codes: Set<number>): boolean {
	if (!ranges) {
		return true
	}

	for (let range of ranges.split(',')) {
		let [start, end] = range.trim().slice(2).split('-')
		let lower = parseInt(start.replaceAll('?', '0'), 16)
		let upper = parseInt(end ?? start.replaceAll('?', 'f'), 16)

		for (let code of codes) {
			if (code >= lower && code <= upper) {
				return true
			}
		}
	}

	return false
}


/** Traverse imports and grouped rules. Inaccessible sheets can be supplied via fontCSS. */
function* fontRules(
	parent: CSSStyleSheet | CSSGroupingRule,
	seen: Set<CSSStyleSheet>
): Generator<CSSFontFaceRule> {
	if ('ownerNode' in parent) {
		if (seen.has(parent) || parent.disabled) {
			return
		}
		seen.add(parent)
	}

	let rules: CSSRuleList
	try {
		rules = parent.cssRules
	}
	catch (error) {
		if ((error as DOMException).name === 'SecurityError') {
			return
		}
		throw error
	}

	for (let rule of rules) {
		if (rule.type === CSSRule.FONT_FACE_RULE) {
			yield rule as CSSFontFaceRule
		}
		else if (rule.type === CSSRule.IMPORT_RULE) {
			let sheet = (rule as CSSImportRule).styleSheet
			if (sheet) {
				yield* fontRules(sheet, seen)
			}
		}
		else if ('cssRules' in rule) {
			yield* fontRules(rule as CSSGroupingRule, seen)
		}
	}
}


/** Resolve URLs relative to the defining stylesheet, preserving weight and style descriptors. */
async function inlineSources(css: string, base: string, loaded: Map<string, Promise<string>>): Promise<string> {
	let urls = [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)]
	for (let match of urls) {
		let source = match[1] ?? match[2] ?? match[3].trim()
		if (source.startsWith('data:')) {
			continue
		}

		let url = new URL(source, base).href
		let data = loaded.get(url)
		if (!data) {
			data = SourceUtils.loadAsDataURI(url)
			loaded.set(url, data)
		}

		css = css.replace(match[0], 'url("' + await data + '")')
	}

	return css
}
