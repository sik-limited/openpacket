import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitSlideCaption, slideCaptionSpace } from '../src/lib/domains/board/model/slide-captions.ts'

test('slide names ellipsize by measured width without splitting graphemes', () => {
  const measure = (text) => Array.from(new Intl.Segmenter().segment(text)).length * 10
  assert.deepEqual(fitSlideCaption('모야드', 33, measure), { text: '모야드', width: 30 })
  assert.deepEqual(fitSlideCaption('가👩‍🎨나다', 30, measure), { text: '가👩‍🎨…', width: 30 })
  assert.equal(fitSlideCaption('루프노트', 22, measure), undefined)
})

test('slide names yield to thumbnails, earlier labels and the viewport edge', () => {
  const room = slideCaptionSpace(250, 150)
  room.reserve({ left: 40, top: 50, right: 150, bottom: 110 })
  assert.equal(room.place({ left: 70, top: 45, right: 115, bottom: 57 }), false)
  assert.equal(room.place({ left: 70, top: 110, right: 115, bottom: 124 }), true)
  assert.equal(room.place({ left: 100, top: 115, right: 129, bottom: 128 }), false)
  assert.equal(room.place({ left: 155, top: 110, right: 210, bottom: 124 }), true)
  assert.equal(room.place({ left: -1, top: 120, right: 40, bottom: 134 }), false)
})
