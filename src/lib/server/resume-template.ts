import type { Slide } from '../types'

export function resumeTemplate(title: string): Slide {
  return {
    title,
    notes: '',
    html: `<main class="resume" lang="en">
  <header>
    <h1 id="name" aria-placeholder="Your Name"></h1>
    <p class="headline" id="headline" aria-placeholder="Professional Title"></p>
    <p class="contact">
      <span id="location" aria-placeholder="City, State"></span>
      <span id="email" aria-placeholder="you@example.com"></span>
      <span id="phone" aria-placeholder="Phone number"></span>
    </p>
  </header>
  <section aria-labelledby="summary">
    <h2 id="summary">Summary</h2>
    <p id="profile" aria-placeholder="Your specialty and a result relevant to the role."></p>
  </section>
  <section aria-labelledby="experience">
    <h2 id="experience">Experience</h2>
    <article>
      <div class="position">
        <h3 id="role-1" aria-placeholder="Most Recent Role"></h3>
        <span class="dates" id="dates-1" aria-placeholder="Month Year – Present"></span>
      </div>
      <p class="organization" id="company-1" aria-placeholder="Company · City, State"></p>
      <ul>
        <li id="impact-1" aria-placeholder="What you changed, who benefited and how you measured the result."></li>
        <li id="impact-2" aria-placeholder="A decision you made and its impact."></li>
      </ul>
    </article>
    <article>
      <div class="position">
        <h3 id="role-2" aria-placeholder="Previous Role"></h3>
        <span class="dates" id="dates-2" aria-placeholder="Month Year – Month Year"></span>
      </div>
      <p class="organization" id="company-2" aria-placeholder="Company · City, State"></p>
      <ul>
        <li id="impact-3" aria-placeholder="A project that demonstrates a relevant skill."></li>
        <li id="impact-4" aria-placeholder="Your contribution and what improved."></li>
      </ul>
    </article>
  </section>
  <section aria-labelledby="education">
    <h2 id="education">Education</h2>
    <div class="position">
      <h3 id="degree" aria-placeholder="Degree, Field of Study"></h3>
      <span class="dates" id="graduation" aria-placeholder="Year"></span>
    </div>
    <p class="organization" id="school" aria-placeholder="School · City, State"></p>
  </section>
  <section aria-labelledby="skills">
    <h2 id="skills">Skills</h2>
    <p id="skills-list" aria-placeholder="Tools, methods and languages."></p>
  </section>
</main>`,
    css: `:root { color: #202225; font: min(calc(100vw / 51), calc(100vh / 60))/1.45 Arial, sans-serif; }
body { font-family: inherit; }
.resume { padding: 4rem min(8vw, 6rem); overflow-wrap: anywhere; }
.resume :is(h1, h2, h3, p, ul) { margin: 0; }
.resume header { padding-bottom: 1.375rem; }
.resume h1 { font: 700 3rem/1.08 Georgia, serif; letter-spacing: -0.026em; color: #132638; }
.resume .headline { margin-top: 0.5625rem; font-size: 1.1875rem; }
.resume .contact { display: flex; gap: 0.25rem 1.25rem; flex-wrap: wrap; margin-top: 0.625rem; color: #414b55; font-size: 0.875rem; }
.resume section + section { margin-top: 1.5rem; }
.resume h2 { margin-bottom: 0.625rem; padding-bottom: 0.3125rem; border-bottom: 1px solid #a4adb6; color: #132638; font-size: 0.875rem; letter-spacing: 0.09em; text-transform: uppercase; }
.resume article + article { margin-top: 1.1875rem; }
.position { display: flex; justify-content: space-between; align-items: baseline; gap: 0.25rem 1.375rem; flex-wrap: wrap; }
.resume h3 { font-size: 1.0625rem; line-height: 1.3; }
.dates { color: #414b55; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
.organization { color: #414b55; }
.resume ul { margin-top: 0.375rem; padding-inline-start: 1.3125rem; }
.resume li + li { margin-top: 0.3125rem; }
.resume [id] { white-space: pre-wrap; }
html:not([data-export]) .resume [aria-placeholder]:empty::before { content: attr(aria-placeholder); opacity: .66; }
html[data-export] .resume [aria-placeholder]:empty,
html[data-export] .resume :is(section, article, .position, .contact, ul):has([aria-placeholder]):not(:has(:is(h3, p, span, li):not(:empty), img, svg, canvas)) { display: none; }`,
    js: ''
  }
}
