export const MAX_ASSET_BYTES = 32_000_000
export const ORDINARY_ASSET_BYTES = 8_000_000

export const assetAccept = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'video/mp4',
  'video/webm',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf'
].join(',')

export function assetLimit(name: string) {
  return /\.(mp4|webm)$/iu.test(name) ? MAX_ASSET_BYTES : ORDINARY_ASSET_BYTES
}

export function assetLimitForMime(mime: string) {
  return mime === 'video/mp4' || mime === 'video/webm' ? MAX_ASSET_BYTES : ORDINARY_ASSET_BYTES
}
