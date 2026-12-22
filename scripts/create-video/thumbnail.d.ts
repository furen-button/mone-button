export interface Recipe { source: string; at: number; upscale: 'none' | 'anime4k' }
export interface Outline { width: number; color: string; blur?: number }
export interface CommonLayer { id: string; x: number; y: number; rotation: number; opacity: number; hidden: boolean; locked: boolean; name?: string; group?: string; slot?: 'frame' | 'face' | 'title' | 'subtitle' }
export interface ImageLayer extends CommonLayer { type: 'image'; src?: string; recipe?: Recipe; scale: number; fit: 'free' | 'cover'; flipX: boolean; outline?: Outline; shadow?: { blur: number; x: number; y: number; color: string }; filter: { blur: number; brightness: number } }
export interface TextLook { font: string; weight: number; color: string; gradient?: { type: 'linear'; from: string; to: string; angle: number; scope: 'line' | 'block' }; emphasisColor: string; outlines: Outline[]; letterSpacing: number; skewX?: number; scaleX?: number }
export interface TextLayer extends CommonLayer, TextLook { type: 'text'; text: string; size: number; lineHeight: number; align: 'left' | 'center' | 'right' }
export interface CommentLayer extends CommonLayer, TextLook { type: 'comment'; w: number; h: number; radius: number; boxColor: string; edgeColor: string; edgeWidth: number; icon?: string; text: string; size: number }
export type ShapeKind = 'spike' | 'arrow' | 'burst'
export interface ShapeLayer extends CommonLayer { type: 'shape'; shape: ShapeKind; w: number; h: number; fill: string; stroke: string; strokeWidth: number }
export interface Style { name: string; style: TextLook }
export interface Styles { version: 1; styles: Style[] }
export interface RectLayer extends CommonLayer { type: 'rect'; w: number; h: number; radius: number; fill: string | { type: 'linear'; from: string; to: string; angle: number } }
export type Layer = ImageLayer | TextLayer | RectLayer | CommentLayer | ShapeLayer;
export interface Group { id: string; name?: string }
export interface Project { version: 1; size: { width: number; height: number }; layers: Layer[]; groups?: Group[] }
export const GROUP_LIMIT: number;
export const THUMBNAIL_SIZE: { width: number; height: number };
export const FONT_WEIGHTS: Record<string, number[]>;
export function parseAssetRef(value: unknown): { type: 'frame' | 'image' | 'face'; id: string } | null;
export function normalizeRecipe(value: unknown): Recipe;
export const SHAPES: ShapeKind[];
export const STYLE_LIMIT: number;
export function normalizeStyles(value: unknown): Styles;
export function applyStyle<T extends TextLayer | CommentLayer>(layer: T, style: Partial<TextLook>): T;
export function normalizeProject(value: unknown, options?: { template?: boolean }): Project;
export function applyTemplate(template: unknown, slots?: { frame?: string | { src: string; recipe: Recipe }; face?: string; title?: string; subtitle?: string }): Project;
