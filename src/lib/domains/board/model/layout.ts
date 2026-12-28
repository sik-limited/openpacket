import { m } from '#lib/paraglide/messages.js'
/** Coordinates are top-left world coordinates; locked cards retain their exact position. */
export type LayoutCard = { id: string; x: number; y: number; locked?: boolean; pinned?: boolean }
export type LayoutOptions = {
  width?: number
  height?: number
  gapX?: number
  gapY?: number
  columns?: number
}

/** Arrange by presentation order, followed by other cards in their existing order.
 * Returns copies in the original card array order and never modifies the order input.
 * Existing overlap between two locked cards is preserved by design.
 */
export function arrangeUnlocked<T extends LayoutCard>(
  cards: readonly T[],
  order: readonly string[],
  options: LayoutOptions = {}
): T[] {
  const width = options.width ?? 320,
    height = options.height ?? 195
  const gapX = options.gapX ?? 52,
    gapY = options.gapY ?? 43
  const columns = options.columns ?? Math.max(4, Math.ceil(Math.sqrt(cards.length)))
  if (
    ![width, height, gapX, gapY, columns].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    gapX < 0 ||
    gapY < 0 ||
    !Number.isInteger(columns) ||
    columns < 1
  )
    throw Error(m.app_layout_size())
  const result = cards.map((card) => ({ ...card }))
  const byId = new Map<string, T>()
  for (const card of result) {
    if (!card.id || byId.has(card.id) || !Number.isFinite(card.x) || !Number.isFinite(card.y))
      throw Error(m.app_canvas_coordinate_invalid())
    byId.set(card.id, card)
  }
  const orderedCards: T[] = [],
    seen = new Set<string>()
  for (const id of [...order, ...byId.keys()]) {
    const card = byId.get(id)
    if (card && !seen.has(id)) {
      seen.add(id)
      orderedCards.push(card)
    }
  }
  // Spatial buckets prevent a full scan of every previously placed card per candidate.
  const buckets = new Map<string, T[]>()
  const visit = (x: number, y: number, fn: (key: string) => void) => {
    const x0 = Math.floor(x / width),
      x1 = Math.ceil((x + width) / width) - 1
    const y0 = Math.floor(y / height),
      y1 = Math.ceil((y + height) / height) - 1
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) fn(`${cx},${cy}`)
  }
  const add = (card: T) =>
    visit(card.x, card.y, (key) => {
      const bucket = buckets.get(key) ?? []
      bucket.push(card)
      buckets.set(key, bucket)
    })
  const overlaps = (x: number, y: number) => {
    let occupied = false
    visit(x, y, (key) => {
      for (const card of buckets.get(key) ?? [])
        if (x < card.x + width && x + width > card.x && y < card.y + height && y + height > card.y) {
          occupied = true
          break
        }
    })
    return occupied
  }
  for (const card of result) if (card.locked) add(card)
  let slot = 0
  for (const card of orderedCards) {
    if (card.locked) continue
    let x: number, y: number
    do {
      x = (slot % columns) * (width + gapX)
      y = Math.floor(slot / columns) * (height + gapY)
      slot++
    } while (overlaps(x, y))
    card.x = x
    card.y = y
    add(card)
  }
  return result
}
