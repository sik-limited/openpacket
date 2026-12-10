/** The host can supply an opt-in local model. */
export type LocalEmbeddingProvider = { modelId: string; embed: (texts: string[]) => Promise<number[][]> }

export function unitVector(vector: number[]) {
  if (!Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite)) return undefined
  const scale = vector.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  if (!scale) return undefined
  const scaled = vector.map((value) => value / scale)
  const length = Math.sqrt(dot(scaled, scaled))
  return scaled.map((value) => value / length)
}

export function dot(a: number[], b: number[]) {
  let value = 0
  for (let i = 0; i < a.length; i++) value += a[i] * b[i]
  return value
}
