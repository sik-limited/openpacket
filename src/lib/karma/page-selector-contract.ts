export const PAGE_SELECTOR_SYNTAX = [
  '#id',
  '.class',
  'tag',
  '[attribute="value"]',
  'section.hero',
  '#id > p:nth-of-type(2)',
  '#id figcaption'
] as const
export const PAGE_SELECTOR_GUIDANCE =
  'Use compound simple selectors (tag, #id, .class, [attribute="value"], :nth-of-type(n), :nth-child(n)) joined by descendant spaces or ">". Selector lists, sibling combinators and other pseudo-classes are unsupported. A target must match exactly one element; outline nodes already carry a unique selector in `s`.'
