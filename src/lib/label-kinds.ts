// What a label can be stuck on, and what a design is made for. Pure.

/** What a label can be stuck on. */
export type LabelKind = 'item' | 'kit' | 'counted' | 'blank';
/** What a design is made for, with the words the pages use. A design for every label gives way to one for its own kind. */
export const DESIGN_KINDS = { any: 'Every label', item: 'Items', kit: 'Kits', counted: 'Counted stock', blank: 'Blank labels' } as const;
/** One of them. */
export type DesignKind = keyof typeof DESIGN_KINDS;
/** Is this one of them? A design comes from a form or the API. */
export const isDesignKind = (v: unknown): v is DesignKind => typeof v === 'string' && Object.hasOwn(DESIGN_KINDS, v);
/** The kind inside a sentence: “prints by itself for kits”. */
export const kindWords = (k: DesignKind) => DESIGN_KINDS[k].toLowerCase();
/** The longest name a design may have. */
export const DESIGN_NAME_MAX = 60;
