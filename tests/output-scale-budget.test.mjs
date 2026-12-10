import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitPdf } from '../src/lib/server/domains/delivery/fit-pdf.ts'

test('PDF size budget never increases the requested resolution', async () => {
  for (const maximum of [0.5, 1, 1.5, 2, 3, 4]) {
    const seen = []
    const result = await fitPdf(
      1,
      async (setting) => {
        seen.push(setting)
        return new Uint8Array(100)
      },
      maximum
    )
    assert.equal(seen[0].scale, maximum)
    assert.ok(seen.every((setting) => setting.scale <= maximum))
    assert.equal(result.setting.scale, 0.5)
    assert.equal(result.fits, false)
  }
})
