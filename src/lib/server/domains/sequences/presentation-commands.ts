import { m } from '#lib/paraglide/messages.js'
import type { Project, Card, Slide } from '../../../types'
import type { Command } from '../../../tools'
import { resolveContent } from '../../../domains/sequences/content.ts'

type Name = 'set_sequence_text' | 'clear_sequence_text' | 'set_common_value' | 'set_presentation_numbering'
type PresentationCommand = Extract<Command, { name: Name }>
type Dependencies = {
  card: (project: Project, id: string) => Card
  source: (version: number) => Slide
  Conflict: new (message: string) => Error
}
/** Apply to the transaction's in-memory project only. Caller owns validation, persistence and events. */
export function applyPresentationCommand(
  p: Project,
  cmd: PresentationCommand,
  { card, source, Conflict }: Dependencies
): string {
  switch (cmd.name) {
    case 'set_sequence_text':
    case 'clear_sequence_text': {
      const a = cmd.args,
        c = card(p, a.pageId)
      const slideGroup = a.sequenceId === null ? undefined : p.slideGroups.find((s) => s.id === a.sequenceId)
      if (a.sequenceId !== null && !slideGroup) throw Error(m.app_group_missing())
      const all = slideGroup ? (slideGroup.overrides ??= {}) : (p.defaultOverrides ??= {})
      const remaining = (all[c.id] ?? []).filter((item) => item.elementId !== a.elementId)
      if (cmd.name === 'set_sequence_text') {
        if (cmd.args.sourceVersion !== c.version) throw new Conflict(m.app_presentation_version_changed())
        const next = [
          ...remaining,
          { elementId: a.elementId, sourceVersion: String(cmd.args.sourceVersion), text: cmd.args.text }
        ]
        const checked = resolveContent(source(c.version).html, String(c.version), next)
        if (!checked.ok)
          throw new Conflict(
            m.app_group_text_conflict({
              details: checked.conflicts.map((item) => `${item.elementId} (${item.reason})`).join(', ')
            })
          )
        all[c.id] = next
      } else if (remaining.length) all[c.id] = remaining
      else delete all[c.id]
      return cmd.name === 'set_sequence_text'
        ? m.app_presentation_text_changed()
        : m.app_presentation_text_restored()
    }
    case 'set_common_value': {
      const { key, value, kind, caseId, period } = cmd.args
      if (kind === 'metric' && (!caseId || !period))
        throw Error(m.app_presentation_outcome_details_required())
      const values = (p.commonValues ??= {})
      if (value === null) delete values[key]
      else
        Object.defineProperty(values, key, {
          value: {
            value,
            version: String(p.revision + 1),
            ...(kind ? { kind } : {}),
            ...(caseId ? { caseId } : {}),
            ...(period ? { period } : {})
          },
          writable: true,
          enumerable: true,
          configurable: true
        })
      return m.app_presentation_shared_value_changed()
    }
    case 'set_presentation_numbering': {
      const { sequenceId: groupId, coverPageId, numberCover } = cmd.args
      const slideGroup = groupId === null ? undefined : p.slideGroups.find((s) => s.id === groupId)
      if (groupId !== null && !slideGroup) throw Error(m.app_group_missing())
      if (coverPageId !== undefined) {
        if (coverPageId === null) delete p.coverPageId
        else {
          card(p, coverPageId)
          p.coverPageId = coverPageId
        }
      }
      if (numberCover !== undefined) {
        if (slideGroup) slideGroup.numberCover = numberCover
        else p.defaultNumberCover = numberCover
      }
      return m.app_presentation_page_numbers_set()
    }
  }
}
