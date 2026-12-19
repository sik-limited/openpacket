type Span = { start: number; end: number }
type Box = Span & { type: string }

function* boxes(data: Buffer, region: Span): Generator<Box> {
  let offset = region.start
  while (offset < region.end) {
    if (region.end - offset < 8) throw new Error('Incomplete media box')
    let size = data.readUInt32BE(offset)
    let header = 8
    if (size === 1) {
      header = 16
      if (region.end - offset < header || data.readUInt32BE(offset + 8) !== 0)
        throw new Error('Invalid media box size')
      size = data.readUInt32BE(offset + 12)
    } else if (size === 0) size = region.end - offset
    if (size < header || offset + size > region.end) throw new Error('Invalid media box size')
    const end = offset + size
    yield { type: data.toString('latin1', offset + 4, offset + 8), start: offset + header, end }
    offset = end
  }
}

function hasMp4Video(data: Buffer, movie: Box) {
  for (const track of boxes(data, movie)) {
    if (track.type !== 'trak') continue
    for (const media of boxes(data, track)) {
      if (media.type !== 'mdia') continue
      for (const handler of boxes(data, media))
        if (
          handler.type === 'hdlr' &&
          handler.end - handler.start >= 12 &&
          data.toString('latin1', handler.start + 8, handler.start + 12) === 'vide'
        )
          return true
    }
  }
  return false
}

export function isoMediaMime(data: Buffer) {
  if (data.length < 16 || data.toString('latin1', 4, 8) !== 'ftyp') return undefined
  const brands = new Set<string>()
  let movie: Box | undefined
  let metadata: Box | undefined
  let mediaData = false
  for (const box of boxes(data, { start: 0, end: data.length })) {
    if (box.type === 'ftyp') {
      if (box.end - box.start < 8 || (box.end - box.start) % 4) return undefined
      brands.add(data.toString('latin1', box.start, box.start + 4))
      for (let offset = box.start + 8; offset < box.end; offset += 4)
        brands.add(data.toString('latin1', offset, offset + 4))
    }
    if (box.type === 'moov') movie = box
    if (box.type === 'meta') metadata = box
    if (box.type === 'mdat' && box.start < box.end) mediaData = true
  }
  if (brands.has('avif') || brands.has('avis')) {
    if (mediaData && (metadata || movie)) return 'image/avif'
    if (metadata && metadata.end - metadata.start >= 4)
      for (const item of boxes(data, { start: metadata.start + 4, end: metadata.end }))
        if (item.type === 'idat' && item.start < item.end) return 'image/avif'
    return undefined
  }
  const mp4Brand = [...brands].some((brand) =>
    /^(?:isom|iso[2-9]|mp4[12]|avc1|hev1|hvc1|dash|cmfc|cmfs|M4V |MSNV)$/u.test(brand)
  )
  if (mp4Brand && movie && mediaData && hasMp4Video(data, movie)) return 'video/mp4'
  return undefined
}

type Element = Span & { id: number }

function vintLength(marker: number) {
  const length = 8 - Math.floor(Math.log2(marker))
  if (!marker || length < 1 || length > 8) throw new Error('Invalid EBML integer')
  return length
}

function* elements(data: Buffer, region: Span): Generator<Element> {
  let offset = region.start
  while (offset < region.end) {
    const idLength = vintLength(data[offset])
    if (idLength > 4 || offset + idLength >= region.end) throw new Error('Invalid EBML element ID')
    const id = data.readUIntBE(offset, idLength)
    offset += idLength
    const sizeLength = vintLength(data[offset])
    if (offset + sizeLength > region.end) throw new Error('Incomplete EBML element size')
    const mask = (1 << (8 - sizeLength)) - 1
    let size = data[offset] & mask
    let unknown = size === mask
    for (let i = 1; i < sizeLength; i++) {
      size = size * 256 + data[offset + i]
      unknown &&= data[offset + i] === 255
    }
    const start = offset + sizeLength
    const end = unknown && (id === 0x18538067 || id === 0x1f43b675) ? region.end : start + size
    if (end > region.end || (unknown && id !== 0x18538067 && id !== 0x1f43b675))
      throw new Error('Invalid EBML element size')
    yield { id, start, end }
    offset = end
  }
}

export function isWebMVideo(data: Buffer) {
  if (data.length < 5 || data.readUInt32BE(0) !== 0x1a45dfa3) return false
  const file = elements(data, { start: 0, end: data.length })
  const header = file.next().value
  if (!header) return false
  let webm = false
  for (const element of elements(data, header))
    if (element.id === 0x4282 && data.toString('latin1', element.start, element.end) === 'webm') webm = true
  if (!webm) return false
  for (const element of file) {
    if (element.id !== 0x18538067) continue
    let video = false
    let cluster = false
    for (const part of elements(data, element)) {
      if (part.id === 0x1f43b675 && part.start < part.end) cluster = true
      if (part.id !== 0x1654ae6b) continue
      for (const entry of elements(data, part)) {
        if (entry.id !== 0xae) continue
        for (const property of elements(data, entry))
          if (
            property.id === 0x83 &&
            property.end - property.start >= 1 &&
            property.end - property.start <= 6 &&
            data.readUIntBE(property.start, property.end - property.start) === 1
          )
            video = true
      }
    }
    if (video && cluster) return true
  }
  return false
}
