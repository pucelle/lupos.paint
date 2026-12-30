import {PaintResourceFlags, PaintResourceType} from './paint-types'
import type {ClipPath, Gradient, LinearGradient, Mask, Pattern, RadialGradient} from '../elements'
import type {PaintElement} from './nodes/element'
import type {PaintGroup} from './nodes/group'
import type {PaintScene} from './scene'


/** Keep detached mask and pattern trees identifiable without adding fields to every node. */
const CONTENT_OWNERS = new WeakMap<PaintElement, PaintResource>()


/** A shared paint input, independent of the main scene's layout and drawing order. */
export abstract class PaintResource {

	/** Custom resources have no built-in representation. */
	get resourceType(): PaintResourceType {
		return PaintResourceType.None
	}

	/** Resource categories inherited by concrete implementations. */
	get resourceFlags(): PaintResourceFlags {
		return PaintResourceFlags.None
	}

	/** Whether this is a Gradient instance or a subclass. */
	isGradient(): this is Gradient {
		return (this.resourceFlags & PaintResourceFlags.Gradient) !== 0
	}

	/** Whether this is a LinearGradient instance or a subclass. */
	isLinearGradient(): this is LinearGradient {
		return this.resourceType === PaintResourceType.LinearGradient
	}

	/** Whether this is a RadialGradient instance or a subclass. */
	isRadialGradient(): this is RadialGradient {
		return this.resourceType === PaintResourceType.RadialGradient
	}

	/** Whether this is a ClipPath instance or a subclass. */
	isClipPath(): this is ClipPath {
		return this.resourceType === PaintResourceType.ClipPath
	}

	/** Whether this is a Mask instance or a subclass. */
	isMask(): this is Mask {
		return this.resourceType === PaintResourceType.Mask
	}

	/** Whether this is a Pattern instance or a subclass. */
	isPattern(): this is Pattern {
		return this.resourceType === PaintResourceType.Pattern
	}

	/** A consumer may use the same resource for both fill and stroke. */
	private users = new Map<PaintElement, number>()

	/** Revision of the data used to create renderer-specific resources. */
	private revision = 0

	/** Optional root owned by a mask or pattern. */
	readonly content: PaintGroup | null = null

	/** Renderer caches can compare this revision to their last successful build. */
	get version(): number {
		return this.revision
	}

	/** Whether content is still measuring or updating. */
	get pending(): boolean {
		return false
	}

	/** @internal Connect a reference when its owner enters a scene. */
	$use(element: PaintElement) {
		let count = this.users.get(element) ?? 0
		this.users.set(element, count + 1)
		if (this.users.size === 1 && count === 0) {
			this.onFirstUse()
		}

		if (this.pending) {
			element.scene?.$updater.waitFor(this)
		}
	}

	/** @internal Disconnect only the removed reference. */
	$release(element: PaintElement) {
		let count = this.users.get(element)
		if (count === 1) {
			this.users.delete(element)
			if (!this.users.size) {
				this.onLastUse()
			}
		}
		else if (count) {
			this.users.set(element, count - 1)
		}
	}

	/** Connect any dependent content on demand. */
	protected onFirstUse() {}

	/** Suspend dependent content when no scene needs it. */
	protected onLastUse() {}

	/** Mark just the dependent graphics or groups in each attached scene. */
	invalidate() {
		this.revision++
		for (let element of this.users.keys()) {
			if (this.pending) {
				element.scene?.$updater.waitFor(this)
			}

			element.invalidatePaint()
		}
	}

	/** Propagate failures from nested component and layout work to the outer frame. */
	protected fail(error: unknown) {
		let scenes = new Set<PaintScene>()
		for (let element of this.users.keys()) {
			if (element.scene) {
				scenes.add(element.scene)
			}
		}

		for (let scene of scenes) {
			scene.$updater.componentFailed(error)
		}
	}

	/** Mark content before any detached children can be inserted. */
	protected own(root: PaintGroup) {
		CONTENT_OWNERS.set(root, this)
	}

	/** @internal Only the resource's private scene can mount its content root. */
	$canMount(_parent: PaintGroup): boolean {
		return false
	}
}


/** Validates a replacement resource before changing the current reference or subscription. */
export function setElementResource(element: PaintElement, key: string, resource: PaintResource | null) {
	let previous = element.$resources?.get(key)
	if (resource) {
		checkForCycles(element, resource)
		element.$resources ??= new Map()
		element.$resources.set(key, resource)
	}
	else {
		element.$resources?.delete(key)
	}

	if (element.scene) {
		previous?.$release(element)
		resource?.$use(element)
	}
}


/** Checks the parent chain for tree and resource cycles before changing either graph. */
export function checkForCycles(parent: PaintElement, child: PaintElement | PaintResource) {
	if (!(child instanceof PaintResource)) {
		let owner = CONTENT_OWNERS.get(child)
		if (owner && (!parent.isGroup() || !owner.$canMount(parent))) {
			throw new Error('Resource content cannot be mounted in another tree.')
		}

		if (!child.isGroup() && !child.$resources) {
			return
		}
	}
	else if (!child.content) {
		return
	}

	for (let node: PaintElement | null = parent; node; node = node.parent) {
		if (node === child) {
			throw new Error('A node cannot contain itself or its ancestor.')
		}

		let owner = CONTENT_OWNERS.get(node)
		if (owner && reaches(child, owner, new Set())) {
			throw new Error('Cyclic paint resource reference.')
		}
	}
}


/** Follow each shared resource at most once while looking for a cycle. */
function reaches(node: PaintElement | PaintResource, target: PaintResource, seen: Set<PaintResource>): boolean {
	if (node instanceof PaintResource) {
		if (node === target) {
			return true
		}
		if (!node.content || seen.has(node)) {
			return false
		}

		seen.add(node)
		return reaches(node.content, target, seen)
	}

	if (node.$resources) {
		for (let resource of node.$resources.values()) {
			if (reaches(resource, target, seen)) {
				return true
			}
		}
	}

	return node.isGroup() && node.children.some(child => reaches(child, target, seen))
}


/** One cache per renderer, so native objects never travel between drawing targets. */
export class PaintResourceCache<T> {

	/** Most recent native value for each resource used by this target. */
	private entries = new Map<PaintResource, {version: number, value: T}>()

	/** Optional release hook for native handles. */
	private release?: (value: T) => void

	constructor(release?: (value: T) => void) {
		this.release = release
	}

	/** Build only on first use or when the resource changes. */
	get<R extends PaintResource>(resource: R, create: (resource: R) => T): T {
		let cached = this.entries.get(resource)
		if (cached?.version === resource.version) {
			return cached.value
		}

		let version = resource.version
		let value = create(resource)
		this.delete(resource)
		this.entries.set(resource, {version, value})
		return value
	}

	/** Release a resource no longer used by this target. */
	delete(resource: PaintResource) {
		let entry = this.entries.get(resource)
		if (entry) {
			this.entries.delete(resource)
			this.release?.(entry.value)
		}
	}

	/** Release all native objects during renderer cleanup. */
	clear() {
		for (let resource of this.entries.keys()) {
			this.delete(resource)
		}
	}
}
