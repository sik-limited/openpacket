import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  convertSize,
  defaultPageSize,
  exportSize,
  pagePresets,
  pdfSize,
  presetIds,
  rotateSize,
  thumbnailSize,
  validExportSize
} from '../src/lib/page-format.ts'
import { pageSizeSchema, resolveSize, sizeInput, scaleSchema } from '../src/lib/commands/page-size.ts'

test('all artboard presets and both orientations share geometry and input constraints', () => {
  for (const id of presetIds) {
    const size = resolveSize(sizeInput.parse(id))
    assert.deepEqual(rotateSize(rotateSize(size)), size)
    for (const pageSize of [size, rotateSize(size)]) {
      assert.deepEqual(pageSizeSchema.parse(pageSize), pageSize)
      assert.ok(Object.values(thumbnailSize({ pageSize })).every((n) => n > 0 && n <= 480))
      assert.ok(validExportSize({ pageSize }, undefined, 1.5))
    }
  }
  assert.deepEqual(convertSize(defaultPageSize('resume'), 'px'), { width: 816, height: 1056, unit: 'px' })
  assert.deepEqual(convertSize({ width: 816, height: 1056, unit: 'px' }, 'mm'), pagePresets.letter)
  assert.deepEqual(pdfSize({ pageSize: pagePresets.letter }), { width: 612, height: 792 })
  assert.deepEqual(exportSize({ pageSize: pagePresets.hd }, { pageSize: pagePresets.a4 }, 2), {
    width: 1588,
    height: 2246
  })
})

test('reject invalid units, out-of-range sizes, unsupported scales and excessive raster dimensions', () => {
  for (const value of [
    'A0',
    { width: 100, height: 600, unit: 'px' },
    { width: 9000, height: 600, unit: 'px' },
    { width: 148.01, height: 210, unit: 'mm' },
    { width: 480, height: 480, unit: 'cm' },
    { width: 480, height: 480, unit: 'px', extra: true }
  ])
    assert.equal(sizeInput.safeParse(value).success, false)
  for (const scale of [0, -1, 1.25, 5, '2']) assert.equal(scaleSchema.safeParse(scale).success, false)
  assert.equal(validExportSize({ pageSize: pagePresets['4k'] }, undefined, 2), true)
  assert.equal(validExportSize({ pageSize: pagePresets['4k'] }, undefined, 3), false)
  assert.equal(
    validExportSize({ pageSize: { width: 4096, height: 4096, unit: 'px' } }, undefined, 1.5),
    false
  )
})
