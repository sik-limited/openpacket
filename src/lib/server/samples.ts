import { m } from '#lib/paraglide/messages.js'
import { existsSync, readFileSync } from 'node:fs'
import type { Slide } from '../types'

type RegisterSampleAsset = (name: string, bytes: Uint8Array) => string
export type SampleSlides = (register: RegisterSampleAsset) => Slide[]

export function example(): { title: string; slides: SampleSlides } {
  return { title: m.app_sample_artist_title(), slides: artistPortfolio }
}

function artistPortfolio(register: RegisterSampleAsset): Slide[] {
  const bundledImages = new URL('../../client/samples/yuna-han/', import.meta.url)
  const images = existsSync(bundledImages)
    ? bundledImages
    : new URL('../../../static/samples/yuna-han/', import.meta.url)
  const paintings = [
    ['rooms-for-late-light', 'Rooms for Late Light', 2026, '60 × 90 cm',
      'A woman sorts black socks in an apartment living room lit by the late afternoon sun.'],
    ['when-the-lift-comes', 'When the Lift Comes', 2026, '75 × 50 cm',
      'A father in striped slides waits for the lift with flattened cardboard and bundled plastic bottles.'],
    ['a-window-full-of-rain', 'A Window Full of Rain', 2025, '65 × 65 cm',
      'A person in pajamas looks through the front door peephole and waits in silence for the courier to leave.'],
    ['where-the-water-stood', 'Where the Water Stood', 2026, '60 × 90 cm',
      'A cafe patron stares past the ice left in their coffee, surrounded by screens, cables and a power strip.'],
    ['the-colour-of-leaving', 'The Colour of Leaving', 2025, '64 × 96 cm',
      'A tired office worker walks past a glass office block holding an iced drink and a phone.'],
    ['after-the-blue-hour', 'After the Blue Hour', 2024, '84 × 56 cm',
      'A student in a long black puffer eats a triangle rice ball inside a convenience store at dusk.'],
    ['end-of-the-line', 'End of the Line', 2025, '60 × 90 cm',
      'A hiker in a bright windbreaker dozes in a priority seat with trekking poles and a full backpack.'],
    ['at-the-crossing', 'At the Crossing', 2026, '72 × 48 cm',
      'A hooded figure holding a paper bag and a phone waits for someone by a crosswalk.'],
    ['late-for-the-spin', 'Late for the Spin', 2025, '60 × 60 cm',
      'A laundromat customer holds a single sock while staring into the dryer.'],
    ['a-plate-for-everything', 'A Plate for Everything', 2026, '70 × 105 cm',
      'A diner carefully carries two heavily loaded plates back to a table at a buffet.'],
    ['two-seconds-more', 'Two Seconds More', 2026, '56 × 84 cm',
      'A supermarket shopper holds a toothpick and watches a sausage sample cook.'],
    ['a-little-more-oil', 'A Little More Oil', 2025, '70 × 70 cm',
      'A woman frying jeon in an apron searches the holiday kitchen for a bottle of cooking oil.'],
    ['missing-ticket', 'Missing Ticket', 2025, '96 × 64 cm',
      'A wedding guest searches their pockets for a meal ticket while holding a phone.']
  ] as const
  const works = paintings.map(([slug, title, year, dimensions, description]) => {
    const filename = slug + '.webp'
    const hash = register(filename, readFileSync(new URL(filename, images)))
    return paintingSlide(title, year, dimensions, description, hash)
  })
  return [
    artistCover(),
    ...works.slice(0, 4),
    artistSection('Between Stops', 'Streets, platforms and errands'),
    ...works.slice(4, 9),
    artistSection('At the Table', 'Buffets, sample counters and the holiday kitchen'),
    ...works.slice(9)
  ]
}

function artistCover(): Slide {
  // Slide frames and exported copies load this font without an external request.
  const inter = readFileSync(
    new URL(import.meta.resolve('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')),
    'base64'
  )
  return {
    title: m.app_sample_cover(),
    notes: m.app_sample_artist_notes(),
    html: `<main class="artist-cover" lang="en">
  <section aria-label="Selected paintings">
    <ul class="paintings">
      <li><span id="painting-1">Rooms for Late Light</span><sup>2026</sup></li>
      <li><em id="painting-2">Where the Water Stood</em><sup>2026</sup></li>
      <li><span id="painting-3">The Colour of Leaving</span><sup>2025</sup></li>
      <li><em id="painting-4">A Window Full of Rain</em><sup>2025</sup></li>
      <li><span id="painting-5">After the Blue Hour</span><sup>2024</sup></li>
    </ul>
    <p class="artist-credit"><span id="artist-name">Yuna Han</span> · Oil and dry pigment on linen</p>
  </section>
  <h1 id="cover-title">ARTIST</h1>
</main>`,
    css: `@font-face {
  font-family: Inter;
  src: url("data:font/woff2;base64,${inter}") format("woff2");
  font-weight: 100 900;
  ascent-override: 76%;
  descent-override: 8%;
  line-gap-override: 0%;
}
body {
  background: #fbfaf7;
  color: #161513;
}
.artist-cover {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: center;
  block-size: 100%;
  padding: 6.7vh 3.2vw 4.8vh;
  text-align: center;
}
.paintings {
  margin: 0;
  padding: 0;
  list-style: none;
  font: 400 min(4.1vw, 7.3vh)/1 "Bodoni 72", Didot, "Times New Roman", serif;
  letter-spacing: -.035em;
}
.paintings li {
  text-wrap: balance;
}
.paintings sup {
  margin-inline-start: .64em;
  vertical-align: super;
  color: #794037;
  font: 550 .24em/1 system-ui, sans-serif;
  letter-spacing: .035em;
  font-variant-numeric: tabular-nums;
}
.artist-credit {
  margin: 2.2vh 0 0;
  font: 500 min(1.2vw, 2.14vh)/1.4 system-ui, sans-serif;
  letter-spacing: .015em;
}
#cover-title {
  margin: 0;
  font: 900 min(26.3vw, 46.75vh)/.84 Inter, Arial, sans-serif;
  letter-spacing: -.05em;
  white-space: nowrap;
  text-box: trim-both cap alphabetic;
}`,
    js: ''
  }
}

function paintingSlide(title: string, year: number, dimensions: string, description: string, hash: string): Slide {
  return {
    title,
    notes: description,
    html: `<main class="painting-slide" lang="en">
  <figure>
    <img src="asset://${hash}" alt="${description}">
    <figcaption>
      <h1 id="work-title">${title}</h1>
      <p><span id="work-year">${year}</span> · <span id="work-medium">Oil and dry pigment on linen</span> · <span id="work-dimensions">${dimensions}</span></p>
    </figcaption>
  </figure>
</main>`,
    css: `body {
  background: #fbfaf7;
  color: #161513;
}
.painting-slide {
  block-size: 100%;
  padding: 4.2vh 4.4vw 3.5vh;
}
figure {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: 2.1vh;
  block-size: 100%;
  margin: 0;
  text-align: center;
}
img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
}
h1 {
  margin: 0;
  font: 400 min(1.7vw, 3.03vh)/1.2 "Bodoni 72", Didot, "Times New Roman", serif;
}
p {
  margin: .55vh 0 0;
  color: #524841;
  font: 500 min(1.03vw, 1.84vh)/1.4 system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
}`,
    js: ''
  }
}

function artistSection(title: string, description: string): Slide {
  return {
    title,
    notes: description,
    html: `<main class="artist-section" lang="en">
  <p>Yuna Han · Selected Paintings</p>
  <h1 id="section-title">${title}</h1>
  <p id="section-description">${description}</p>
</main>`,
    css: `body {
  background: #302923;
  color: #f7f2e8;
}
.artist-section {
  display: grid;
  align-content: space-between;
  block-size: 100%;
  padding: 6vh 5vw;
  text-align: center;
}
h1 {
  margin: 0;
  font: italic 400 min(11.4vw, 20.2vh)/1 "Bodoni 72", Didot, "Times New Roman", serif;
  letter-spacing: -.045em;
  text-wrap: balance;
}
p {
  margin: 0;
  font: 500 min(1.25vw, 2.22vh)/1.4 system-ui, sans-serif;
  letter-spacing: .015em;
}`,
    js: ''
  }
}

let pretendard: Buffer | undefined

export function blank(title: string, register?: RegisterSampleAsset): Slide {
  let font = ''
  if (register) {
    pretendard ??= readFileSync(
      new URL(import.meta.resolve('pretendard/dist/web/variable/woff2/PretendardVariable.woff2'))
    )
    const hash = register('PretendardVariable.woff2', pretendard)
    font = `@font-face { font-family: Pretendard; src: url("asset://${hash}") format("woff2"); font-weight: 100 900; font-display: swap; }
body { font-family: Pretendard, sans-serif; }
`
  }
  return {
    title,
    notes: '',
    html: `<main><h1>${title.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</h1><p>${m.app_project_intro_prompt()}</p></main>`,
    css: font + 'body { background: #fff; color: #19191b; }\nmain { padding: 26.4vh 7.2vw; overflow-wrap: anywhere; }\nh1 { font-size: 10.8vmin; letter-spacing: -.06em; }\np { font-size: 4.45vmin; }',
    js: ''
  }
}
