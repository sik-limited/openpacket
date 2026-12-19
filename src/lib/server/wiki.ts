import { operationSignal, progress } from './operation.ts'
import { m } from '#lib/paraglide/messages.js'
import { locales } from '#lib/paraglide/runtime.js'
import { execFile } from 'node:child_process'
import { compiledLocalModel, localModelProcess } from './domains/knowledge/local-model.ts'
import { bm25, snippet } from './lexical.ts'
import { pageText } from '../karma/page-document.ts'
import type { Slide, Article, Project, Proposal } from '../types'

// Edges are deliberately one-way. React implies frontend experience, the reverse is not evidence of React.
const taxonomy: Record<string, [string, string?]> = {
  프론트엔드: ['프론트엔드|프런트엔드|front[ -]?end|웹 개발'],
  React: ['\\breact(?:js)?\\b|리액트', '프론트엔드'],
  Vue: ['\\bvue(?:js)?\\b|뷰제이에스', '프론트엔드'],
  Svelte: ['svelte(kit)?|스벨트', '프론트엔드'],
  TypeScript: ['typescript|타입스크립트|\\bts\\b', '프론트엔드'],
  JavaScript: ['javascript|자바스크립트|\\bjs\\b', '프론트엔드'],
  접근성: ['접근성|wcag|accessibility', '프론트엔드'],
  '성능 최적화': ['성능|최적화|performance|최적화|lighthouse', '프론트엔드'],
  백엔드: ['백엔드|back[ -]?end|서버 개발'],
  데이터베이스: ['데이터베이스|sqlite|postgres|mysql|\\bsql\\b', '백엔드'],
  Kubernetes: ['kubernetes|k8s|쿠버네티스'],
  Docker: ['docker|도커'],
  AWS: ['\\baws\\b|아마존 웹 서비스'],
  Python: ['python|파이썬'],
  AI: ['\\bai\\b|인공지능|머신러닝|machine learning|생성형'],
  LLM: ['\\bllm\\b|언어 모델|언어모델', 'AI'],
  RAG: ['\\brag\\b|검색 증강', 'LLM'],
  '제품 디자인': ['프로덕트 디자|제품 디자|product design|ux|\\bui\\b|사용자 경험'],
  Figma: ['figma|피그마', '제품 디자인'],
  '디자인 시스템': ['디자인 ?시스템|디자인 토큰|design system', '제품 디자인'],
  '사용자 조사': ['인터뷰|사용자 (조사|연구)|리서치|usability|user research', '제품 디자인'],
  프로토타이핑: ['프로토타입|프로토타이핑|prototyp', '제품 디자인'],
  브랜딩: ['브랜딩|브랜드|아이덴티티|branding|identity|\\bbx\\b'],
  '그래픽 디자인': ['그래픽|타이포그래피|graphic|typography|편집 디자인'],
  모션: ['모션|애니메이션|motion|animation'],
  '3D': ['3d|입체|렌더링|블렌더|blender|시네마 4d'],
  WebGL: ['webgl|three\\.?js|셰이더|shader', '3D'],
  '데이터 분석': ['분석|시각화|지표|데이터 기반|analytics|a/b', '데이터'],
  데이터: ['데이터|data'],
  협업: ['협업|협력|커뮤니케이션|소통|collaboration'],
  리더십: ['리더십|리딩|팀장|리드 경험|leadership'],
  모바일: ['모바일|mobile|앱 디자인'],
  iOS: ['ios|swift|아이폰', '모바일'],
  Android: ['android|안드로이드|kotlin', '모바일']
}
export function concepts(text: string, expand = false) {
  const set = new Set<string>()
  for (const [name, [pattern]] of Object.entries(taxonomy)) {
    if (new RegExp(pattern, 'iu').test(text)) {
      set.add(name)
      if (expand) {
        let parent = taxonomy[name][1]
        while (parent) {
          set.add(parent)
          parent = taxonomy[parent]?.[1]
        }
      }
    }
  }
  return [...set]
}
export function indexPage(id: string, slide: Slide): Article {
  const body = pageText(slide.html) ?? ''
  return {
    id,
    title: slide.title,
    body,
    notes: slide.notes,
    topics: concepts([slide.title, slide.notes, body].join(' '), true)
  }
}
export function retrieve(articles: Article[], query: string) {
  const wanted = concepts(query)
  const docs = articles.flatMap((a) => {
    const text = `${a.title}\n${a.notes}\n${a.body}`
    return (text.match(/[\s\S]{1,700}/gu) ?? []).map((chunk, i) => ({ id: a.id + ':' + i, text: chunk }))
  })
  const matches = new Map<string, { text: string; score: number }>()
  const byId = new Map(docs.map((d) => [d.id, d.text]))
  for (const hit of bm25(docs, query, docs.length)) {
    const id = hit.id.slice(0, hit.id.lastIndexOf(':'))
    if (!matches.has(id)) matches.set(id, { text: byId.get(hit.id)!, score: hit.score })
  }
  const candidates = articles.map((a) => {
    const hit = matches.get(a.id)
    const topics = wanted.filter((t) => a.topics.includes(t))
    const text = hit?.text ?? [a.title, a.notes, a.body].join(' ')
    return {
      id: a.id,
      title: a.title,
      topics,
      links: a.topics,
      excerpt: snippet(text, query, 125),
      lexical: hit?.score ?? 0,
      score: 0
    }
  })
  const exact = candidates
    .filter((c) => c.topics.length)
    .sort((a, b) => b.topics.length - a.topics.length || b.lexical - a.lexical)
  const words = candidates.filter((c) => c.lexical > 0).sort((a, b) => b.lexical - a.lexical)
  for (const list of [exact, words]) list.forEach((c, i) => (c.score += 1 / (61 + i)))
  const threshold = (words[0]?.lexical ?? 0) * 0.18
  return {
    wanted,
    hits: candidates
      .filter(
        (c) =>
          c.topics.length || (c.lexical > 0 && c.lexical >= threshold && (!wanted.length || c.lexical > 1.2))
      )
      .sort((a, b) => b.score - a.score || b.lexical - a.lexical)
  }
}
async function localRank(input: string) {
  if (process.platform !== 'darwin' || process.env.OPENPACKET_LLM === 'off') return null
  const path = await compiledLocalModel('rank')
  return await new Promise<{ numbers: number[]; gaps: string[] }>((ok, fail) => {
    progress('ranking')
    const child = execFile(
      path,
      { ...localModelProcess(), signal: operationSignal(), timeout: 45000, maxBuffer: 100000 },
      (err, out) => {
        if (err) return fail(err)
        try {
          const obj = JSON.parse(out)
          if (!Array.isArray(obj.numbers) || !Array.isArray(obj.gaps)) throw Error()
          ok(obj)
        } catch {
          fail(new Error(m.app_summary_model_format()))
        }
      }
    )
    child.stdin?.on('error', fail)
    child.stdin?.end(input)
  })
}
export async function propose(
  p: Project,
  articles: Article[],
  job: string,
  limit: number,
  results: ReturnType<typeof retrieve>
): Promise<Proposal> {
  const { wanted, hits } = results
  const all = new Set(articles.flatMap((a) => a.topics))
  const gaps: string[] = wanted
    .filter((t) => !all.has(t))
    .map((t) => m.app_wiki_missing_skill_example({ skill: t }))
  const pool = hits.slice(0, 16)
  const prompt = JSON.stringify({
    job: job.slice(0, 1100),
    skills: [...all],
    limit,
    candidates: pool.map((c, i) => ({
      n: i + 1,
      title: c.title.slice(0, 35),
      evidence: c.excerpt.slice(0, 90)
    }))
  })
  const ai = await localRank(prompt).catch(() => null)
  const choices =
    ai?.numbers.filter((n) => Number.isInteger(n) && n >= 1 && n <= pool.length).map((n) => pool[n - 1]) ?? []
  const strong = hits.filter((h) => h.topics.length || !wanted.length || h.lexical > 3)
  const ranked = Array.from(new Set([...choices, ...strong])).slice(0, limit)
  if (ai)
    for (const gap of ai.gaps.slice(0, 4))
      if (
        typeof gap === 'string' &&
        gap.length > 1 &&
        gap.length < 200 &&
        !concepts(gap).some((t) => all.has(t) || wanted.includes(t))
      )
        gaps.push(gap)
  if (!ranked.length && !gaps.length) gaps.push(m.app_wiki_missing_job_match())
  const order = ranked.map((c) => c.id)
  const coverTitles = new Set<string>(locales.map((locale) => m.app_sample_cover({}, { locale })))
  const cover = articles.find((a) => coverTitles.has(a.title))
  if (cover && order.length && limit > 1) {
    const rest = order.filter((id) => id !== cover.id)
    order.splice(0, order.length, cover.id, ...rest.slice(0, limit - 1))
  }
  return {
    order,
    revision: p.revision,
    engine: ai ? m.app_wiki_apple_search() : m.app_wiki_local_search(),
    gaps: [...new Set(gaps)],
    evidence: order.map((id) => {
      const c = hits.find((h) => h.id === id)
      return {
        id,
        reason:
          id === cover?.id
            ? m.app_project_cover_label()
            : c
              ? [c.topics.join(' · '), c.excerpt].filter(Boolean).join(' — ')
              : ''
      }
    })
  }
}
