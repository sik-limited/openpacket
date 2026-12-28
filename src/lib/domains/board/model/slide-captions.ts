type Bounds = { left: number; top: number; right: number; bottom: number }
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function fitSlideCaption(title: string, available: number, measure: (text: string) => number) {
  if (available < 24) return
  const width = measure(title)
  if (width <= available) return { text: title, width }

  const ends = [...graphemes.segment(title)].map(({ index, segment }) => index + segment.length)
  let start = 0
  let end = ends.length
  let result: { text: string; width: number } | undefined
  while (start < end) {
    const i = Math.floor((start + end) / 2)
    const text = title.slice(0, ends[i]).trimEnd() + '…'
    const width = measure(text)
    if (width <= available) {
      result = { text, width }
      start = i + 1
    } else end = i
  }
  return result
}

// Index screen-space obstacles so a dense board needn't compare every name against every slide.
export function slideCaptionSpace(width: number, height: number) {
  const cells = new Map<string, Bounds[]>()
  const cellSize = 64
  function* keys(b: Bounds) {
    for (let y = Math.floor(Math.max(b.top, 0) / cellSize); y < Math.min(b.bottom, height) / cellSize; y++)
      for (let x = Math.floor(Math.max(b.left, 0) / cellSize); x < Math.min(b.right, width) / cellSize; x++)
        yield `${x}:${y}`
  }
  function reserve(bounds: Bounds) {
    for (const key of keys(bounds)) {
      const entries = cells.get(key)
      if (entries) entries.push(bounds)
      else cells.set(key, [bounds])
    }
  }
  return {
    reserve,
    place(bounds: Bounds) {
      if (bounds.left < 0 || bounds.right > width || bounds.top < 0 || bounds.bottom > height) return false
      for (const key of keys(bounds)) {
        if (
          cells
            .get(key)
            ?.some(
              (b) =>
                bounds.left < b.right &&
                bounds.right > b.left &&
                bounds.top < b.bottom &&
                bounds.bottom > b.top
            )
        )
          return false
      }
      reserve(bounds)
      return true
    }
  }
}
