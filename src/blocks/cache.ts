import {CacheBlock} from 'lupos'
import type {PaintCompiledTemplateResult, PaintTemplate} from '../template'


/** Paint uses distinct import names so a module can also contain HTML templates. */
export const PaintCacheBlock = CacheBlock<PaintCompiledTemplateResult, PaintTemplate>
export type PaintCacheBlock = CacheBlock<PaintCompiledTemplateResult, PaintTemplate>


export {PaintCacheBlock as PaintCacheableIfBlock, PaintCacheBlock as PaintCacheableSwitchBlock}
