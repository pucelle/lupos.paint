import {CacheableKeyedBlock, KeyedBlock} from 'lupos'
import type {PaintCompiledTemplateResult, PaintTemplate} from '../template'


/** Retain the active key while a branch stays mounted. */
export const PaintKeyedBlock = KeyedBlock<PaintCompiledTemplateResult, PaintTemplate>
export type PaintKeyedBlock = KeyedBlock<PaintCompiledTemplateResult, PaintTemplate>


/** Retain keyed Paint branches for reattachment. */
export const PaintCacheableKeyedBlock = CacheableKeyedBlock<PaintCompiledTemplateResult, PaintTemplate>
export type PaintCacheableKeyedBlock = CacheableKeyedBlock<PaintCompiledTemplateResult, PaintTemplate>
