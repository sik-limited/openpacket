/** Child concepts imply parents; a parent does not prove any particular child. */
const parents: Record<string, string[]> = {
  React: ['프론트엔드'],
  Vue: ['프론트엔드'],
  Svelte: ['프론트엔드'],
  TypeScript: ['프론트엔드'],
  JavaScript: ['프론트엔드'],
  LLM: ['AI'],
  RAG: ['LLM']
}
export function implies(actual: string, requested: string): boolean {
  const seen = new Set<string>()
  const visit = (concept: string): boolean => {
    if (concept === requested) return true
    if (seen.has(concept)) return false
    seen.add(concept)
    return (parents[concept] ?? []).some(visit)
  }
  return visit(actual)
}
