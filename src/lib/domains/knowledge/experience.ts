import { concepts } from './ontology.ts'
import { redactLocalPaths } from './redact.ts'

const design = /디자인(?!어)|(?:화면|UI|UX|인터페이스)(?:을|를)?\s*설계|\bdesign(?:ed|ing)?\b/iu
const development =
  /개발(?!자)|구현|코드(?:를)?\s*작성|(?:웹 도구|앱|서비스)를?\s*만들|\b(?:built|developed|implemented|coded|development)\b/iu
const exclusion =
  /않|못했|없(?:음|다|습니다|었|는)|아니|안\s*(?:했|함|썼|사용)|대신|제외|외주|협력사|동료(?:가|는)|팀원|팀(?:이|은|에서)|다른\s*(?:사람|프로젝트)|개발자(?:와|가|는)|디자이너(?:와|가|는)|고객이|사용자가|작가가|다른 회사|타사|담당자(?:가|는)|파트너(?:가|는)|대행사|예정|계획|검토|가정|가상의|희망|채용|모집|할 예정|해볼|수강|\b(?:not|never|no|without|vendor|team|we|they|outsourced|planned|plan|would|will|instead|didn't)\b/iu
// The collaborator's technology does not establish the author's skill.
const jointWork =
  /(?:개발자|디자이너|동료|팀원)(?: 한 명)?(?:와|과|하고)\s*(?:협업했|함께 만들었|역할을 나눴|역할을 나눠)/u
const performed =
  /(?:개발|구현|구축|활용|설계|디자인|제작|진행|수행|사용|작성|배포|운영|점검|분석|담당|출시|검증|개선|실험|조사|협업|기획)(?:을|를)?\s*(?:직접\s*)?(?:했|하였|함(?=\s|[.!]|$))|맡았|만들었|담당했습니다|(?:직접|혼자)\s*(?:했|맡았|수행했|진행했)|(?:제|나의)\s*역할.{1,90}(?:였습니다|입니다|이었다)|\bI\s+(?:personally\s+)?(?:designed|developed|built|implemented|wrote|used|migrated|deployed|created|led|coded)\b/iu

export function dualRoleQuery(query: string) {
  return (
    design.test(query) &&
    development.test(query) &&
    /직접|내가|본인|모두|둘 다|혼자|\bboth\b/iu.test(query) &&
    !/또는|아니면|제외|않|\bor\b/iu.test(query)
  )
}

export type Passage = {
  pageId: string
  version: number
  location: { start: number; end: number }
  quote: string
  skills: string[]
  roles: string[]
  attribution: 'performed' | 'excluded' | 'unclear'
}

// Keep offsets in the original pageText coordinate space. Never splice two sentences into one claim.
export function passages(pageId: string, version: number, body: string): Passage[] {
  const result: Passage[] = []
  for (const match of body.matchAll(/[^\n]+?(?:[.!?。](?=\s|$)|(?=\n|$))/gu)) {
    const quote = match[0].trim()
    if (!quote || quote.length > 600 || quote.includes('[image:') || redactLocalPaths(quote) !== quote)
      continue
    const start = match.index + match[0].indexOf(quote)
    const roles = []
    if (design.test(quote)) roles.push('design')
    if (development.test(quote)) roles.push('development')
    const collaboration = jointWork.test(quote) && !exclusion.test(quote.replace(jointWork, ''))
    const skills = collaboration ? ['협업'] : concepts(quote, true)
    const attribution = collaboration
      ? 'performed'
      : exclusion.test(quote)
        ? 'excluded'
        : performed.test(quote)
          ? 'performed'
          : 'unclear'
    result.push({
      pageId,
      version,
      location: { start, end: start + quote.length },
      quote,
      skills,
      roles: collaboration ? [] : roles,
      attribution
    })
  }
  return result
}

export function dualRoleEvidence(items: Passage[]) {
  return items.find((p) => p.attribution === 'performed' && p.roles.length === 2)
}
