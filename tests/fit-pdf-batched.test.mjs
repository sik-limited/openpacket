import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitPdf, fitPdfBatched, pdfSettings } from '../src/lib/server/domains/delivery/fit-pdf.ts'

const scales = [0.5, 1, 1.5, 2, 3, 4]
// Small deterministic generator so a failure reproduces.
function random(seed) {
  return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
}

test('batched size budget picks exactly the setting the sequential one picks', async () => {
  const next = random(7)
  for (let run = 0; run < 3000; run++) {
    const maxScale = scales[run % scales.length]
    const settings = pdfSettings(maxScale)
    // Each setting is smaller than the one before, by a random step.
    let size = 1000 + Math.floor(next() * 9_000)
    const sizes = settings.map(() => (size = Math.max(1, Math.floor(size * (0.3 + next() * 0.69)))))
    const limit = 1 + Math.floor(next() * sizes[0] * 1.2)
    const key = (s) => settings.findIndex((x) => x.scale === s.scale && x.quality === s.quality)
    const sequential = await fitPdf(limit, async (s) => new Uint8Array(sizes[key(s)]), maxScale)
    let passes = 0
    const batched = await fitPdfBatched(
      limit,
      async (list) => {
        passes++
        assert.ok(list.every((s) => s.scale <= maxScale))
        return list.map((s) => new Uint8Array(sizes[key(s)]))
      },
      maxScale
    )
    assert.deepEqual(batched.setting, sequential.setting, `run ${run}`)
    assert.equal(batched.size, sequential.size)
    assert.equal(batched.fits, sequential.fits)
    assert.ok(passes <= Math.max(1, Math.ceil(settings.length / 2)), `run ${run} took ${passes} passes`)
  }
})

test('batched size budget keeps the first fit even when sizes do not shrink in order', async () => {
  const next = random(11)
  for (let run = 0; run < 2000; run++) {
    const maxScale = scales[run % scales.length]
    const settings = pdfSettings(maxScale)
    const sizes = settings.map(() => 1 + Math.floor(next() * 1000))
    const limit = 1 + Math.floor(next() * 1000)
    let asked = 0
    const result = await fitPdfBatched(
      limit,
      async (list) => {
        asked += list.length
        assert.ok(asked <= settings.length, 'never measures a setting twice')
        return list.map(
          (s) =>
            new Uint8Array(sizes[settings.findIndex((x) => x.scale === s.scale && x.quality === s.quality)])
        )
      },
      maxScale
    )
    const first = sizes.findIndex((size) => size <= limit)
    assert.deepEqual(result.setting, settings.at(first), `run ${run}`)
    assert.equal(result.size, sizes.at(first))
    assert.equal(result.fits, first >= 0)
  }
})

test('batched size budget measures the full-scale settings together first', async () => {
  for (const maxScale of scales) {
    const calls = []
    await fitPdfBatched(1, async (list) => (calls.push(list), list.map(() => new Uint8Array(100))), maxScale)
    assert.ok(calls[0].every((s) => s.scale === maxScale))
    assert.equal(calls[0].length, pdfSettings(maxScale).filter((s) => s.scale === maxScale).length)
  }
})
