import { m } from '#lib/paraglide/messages.js'
/** Remove local paths from externally visible text; leave explicit HTTP(S) URLs intact. */
export function redactLocalPaths(text: string): string {
  return text
    .split(/(https?:\/\/[^\s<>"']+)/giu)
    .map((part, index) => {
      if (index % 2 === 1) return part
      return part
        .replace(/file:\/\/[^\r\n<>"']*/giu, m.app_path_removed())
        .replace(/(?:[A-Za-z]:\\|\\\\)[^\r\n<>"']*/gu, m.app_path_removed())
        .replace(/(?:~\/|\/)[^\r\n<>"']+/gu, (match, offset: number, whole: string) => {
          if (offset > 0 && /[\p{L}\p{N}_]/u.test(whole[offset - 1])) return match
          if (/^\/\d+(?:\/\d+)*$/u.test(match.trim())) return match
          return m.app_path_removed()
        })
    })
    .join('')
}
