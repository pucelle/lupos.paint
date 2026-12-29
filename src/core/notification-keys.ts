/** Use these special property names to do notify and subscription. */
export const enum NotificationKey {

	/** 
	 * Tree relationships and authored inputs are published immediately.
	 * To notify tree changes before layout.
	 */
	Parent = 'parent',
	Scene = 'scene',
	StructureRevision = '$structureRevision',
	Transform = 'transform',
	Visible = 'visible',
	Opacity = 'opacity',
	Layout = 'layout',

	/** 
	 * Connected elements publish these outputs after placement and world propagation.
	 * To notify the changed things when doing layout, and may cause additional layout.
	 */
	GeometryRevision = '$geometryRevision',
	LocalBox = 'localBox',
	TargetLocalBox = 'targetLocalBox',
	LayoutBox = 'layoutBox',
	ContentBox = 'contentBox',
	AlignedAnchor = 'alignedAnchor',
	LayoutOffset = 'layoutOffset',
	WorldTransform = 'worldTransform',
	TargetWorldTransform = 'targetWorldTransform',
	WorldVisible = 'worldVisible',
	WorldOpacity = 'worldOpacity',
}
