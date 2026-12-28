// Edges are deliberately one-way. React broadens frontend searches, the reverse is not evidence of React.
const taxonomy: Record<string, [string, string?]> = {
  프론트엔드: ['프론트엔드|프런트엔드|front[ -]?end|웹 개발'],
  React: ['\\breact(?:js)?\\b(?! native)|리액트(?! 네이티브)', '프론트엔드'],
  Vue: ['\\bvue(?:js)?\\b|뷰제이에스', '프론트엔드'],
  Svelte: ['svelte(kit)?|스벨트', '프론트엔드'],
  TypeScript: ['typescript|타입스크립트|\\bts\\b', '프론트엔드'],
  JavaScript: ['javascript|자바스크립트|(?<![.])\\bjs\\b', '프론트엔드'],
  접근성: ['접근성|wcag|accessibility', '프론트엔드'],
  '성능 최적화': ['성능 ?최적화|performance optimization|lighthouse', '프론트엔드'],
  백엔드: ['백엔드|back[ -]?end|서버 개발'],
  데이터베이스: ['데이터베이스|sqlite|postgres(?:ql)?|mysql|database', '백엔드'],
  Kubernetes: ['kubernetes|k8s|쿠버네티스'],
  Docker: ['docker|도커'],
  AWS: ['\\baws\\b|아마존 웹 서비스'],
  SQL: ['\\bsql\\b', '데이터베이스'],
  ReactNative: ['react native|리액트 네이티브', '모바일'],
  GraphQL: ['\\bgraphql\\b|그래프큐엘'],
  Rust: ['\\brust\\b|러스트'],
  'Node.js': ['\\bnode[.]?js\\b'],
  'Claude Code': ['claude code|클로드 코드'],
  Codex: ['\\bcodex\\b|코덱스'],
  '제품 기획': ['(?:제품|프로덕트) ?기획|product management'],
  영어: ['영어|\\benglish\\b'],
  'A/B 테스트': ['a/b 테스트|a/b test'],
  '게임 개발': ['게임 ?개발|game development'],
  Python: ['python|파이썬'],
  AI: ['\\bai\\b|인공지능|머신러닝|machine learning|생성형'],
  LLM: ['\\bllm\\b|언어 모델|언어모델', 'AI'],
  RAG: ['\\brag\\b|검색 증강', 'LLM'],
  '제품 디자인': [
    '프로덕트 디자인|제품 디자인|product design|화면(?:을)? 설계|\\bux\\b|\\bui\\b|사용자 경험'
  ],
  Figma: ['figma|피그마', '제품 디자인'],
  '디자인 시스템': ['디자인 ?시스템|디자인 토큰|design system', '제품 디자인'],
  '사용자 조사': ['인터뷰|사용자 (조사|연구|리서치)|리서치|usability|user research', '제품 디자인'],
  프로토타이핑: ['프로토타입|프로토타이핑|prototyp', '제품 디자인'],
  브랜딩: ['브랜딩|브랜드|아이덴티티|branding|identity|\\bbx\\b'],
  '그래픽 디자인': ['그래픽|타이포그래피|graphic|typography|편집 디자인'],
  모션: ['모션|애니메이션|motion|animation'],
  '3D': ['3d|입체|렌더링|블렌더|blender|시네마 4d'],
  WebGL: ['webgl|three\\.?js|셰이더|shader', '3D'],
  '데이터 분석': ['데이터 ?분석|데이터 시각화|사용 기록 분석|analytics|a/b 테스트', '데이터'],
  데이터: ['데이터(?!베이스)|\\bdata\\b'],
  협업: ['협업|협력|커뮤니케이션|소통|collaboration'],
  리더십: ['리더십|리딩|팀장|리드 경험|leadership'],
  모바일: ['모바일|mobile|앱 디자인'],
  iOS: ['ios|swift|아이폰', '모바일'],
  Android: ['android|안드로이드|kotlin', '모바일']
}
const patterns = Object.entries(taxonomy).map(([name, [pattern]]) => ({
  name,
  regex: new RegExp(pattern, 'iu')
}))

export function implies(actual: string, requested: string): boolean {
  let key: string | undefined = actual
  while (key && Object.hasOwn(taxonomy, key)) {
    if (key === requested) return true
    key = taxonomy[key][1]
  }
  return actual === requested
}

export function concepts(text: string, expand = false) {
  const set = new Set<string>()
  for (const { name, regex } of patterns) {
    if (regex.test(text)) {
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

// Keep the residue so an unknown skill or constraint cannot disappear from a requirement.
export function unmatchedWords(text: string) {
  for (const { regex } of patterns) text = text.replace(new RegExp(regex.source, 'giu'), ' ')
  return text
    .replace(
      /(?:\d+\s*(?:년|years?)|이상|실무|개발|사용|활용|직접|담당|경험|경력|필수|우대|구현|구축|보유|가능|이신 분|있는 분|또는|혹은|및|그리고|[와과을를의로]|기반|\b(?:or|and|experience|with|using|required|at least|development)\b|[\s,·+&.:/-])/giu,
      ''
    )
    .trim()
}
