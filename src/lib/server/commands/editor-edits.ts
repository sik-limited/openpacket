import { learnFromEdit } from '../domains/memory/learning'
import { pageSizeOf, sameSize } from '../../page-format'
import { resolveSize } from '../../commands/page-size'
import { m } from '#lib/paraglide/messages.js'
import { historyTarget } from '../domains/history/undo'
import { deletePages } from '../domains/library/delete-page'
import { detachGroupPage, placeInGroup, transferGroupPage } from '../../domains/board/model/group-transfer'
import {
  sequenceState,
  setSequenceOrder,
  assertGroupOrder,
  followOrder,
  insertionRange,
  unstackOrder
} from '../../domains/sequences/group-order'
import { Conflict } from './errors'
import { replaceEvidence, replaceRequirementLinks } from '../domains/knowledge/evidence-commands'
import { randomUUID } from 'node:crypto'
import type { Project } from '../../types'
import { createPageSource, applyPageDocumentOperations } from '../../karma/page-document'
import { jobHash } from '../domains/matching/evidence'
import { blank } from '../samples'
import { resumeTemplate } from '../resume-template'
import { validateOrder } from '../../domains/sequences/constraints'
import { prepareImport } from '../domains/library/import-pages'
import { getAsset, putAsset } from '../domains/library/assets'
import { readSubmission } from '../domains/history/freeze'
import { planSubmissionRestore } from '../domains/history/restore-plan'
import { createGroupFromSubmission } from '../domains/history/submission-restore-command'
import { referencedAssetHashes } from '../../domains/library/asset-references'
import { applyPresentationCommand } from '../domains/sequences/presentation-commands'
import { arrangeUnlocked } from '../../domains/board/model/layout'
import {
  createChangeProposal,
  applyChangeProposal,
  type ProposalCommandsDependencies
} from '../domains/review/proposal-commands'
import { enforceDependencies, validateDependencyGraph } from '../../domains/sequences/dependencies'
import type { EditorEdit } from '../../commands/editor'
import { append, card, checkpoint, create, db, readProject, source, store, validOrder } from '../db'
import { copyPages } from '../domains/library/copy-command'

function activateGroup(p: Project, id: string | null) {
  if (!id) {
    p.order = p.baseOrder?.slice() ?? p.order
    delete p.activeGroupId
    delete p.baseOrder
    return
  }
  const slideGroup = p.slideGroups.find((s) => s.id === id)
  if (!slideGroup) throw Error(m.app_group_missing())
  if (!p.activeGroupId) p.baseOrder = p.order.slice()
  p.activeGroupId = slideGroup.id
  p.order = validOrder(p, slideGroup.order).slice()
}
function proposalDependencies(): ProposalCommandsDependencies {
  return {
    card,
    source,
    store,
    createId: randomUUID,
    conflict: (message) => new Conflict(message),
    applyOperations: (slide, operations) =>
      applyPageDocumentOperations(createPageSource(slide), operations).document
  }
}
export function applyEdit(cmd: EditorEdit, editor = false): { project: Project; extras?: Record<string, unknown> } {
  if (cmd.name === 'create_project') {
    const { title, type, pageSize } = cmd.args
    return { project: create(title, { type, pageSize: pageSize && resolveSize(pageSize) }) }
  }
  const p = readProject(cmd.args.projectId)
  if (cmd.args.expectedRevision !== p.revision) throw new Conflict(m.app_db_new_changes(), p.revision)
  let importResult: { pageIds: string[] } | undefined
  let copied: { pageIds: string[]; missing: unknown[] } | undefined
  let insertion: { inserted: string[]; skipped: string[] } | undefined
  const extras = () => ({
    copyResult: copied,
    importResult,
    insertion,
    jobHash: cmd.name === 'save_requirement_links' ? jobHash(cmd.args.job, cmd.args.requirements) : undefined
  })
  let label = ''
  switch (cmd.name) {
    case 'save_page_evidence': {
      const page = card(p, cmd.args.pageId)
      replaceEvidence(p, page, source(page.version), cmd.args)
      label = m.app_history_edited_evidence()
      break
    }
    case 'save_requirement_links':
      replaceRequirementLinks(p, cmd.args)
      label = m.app_history_linked_evidence()
      break
    case 'copy_pages':
      copied = copyPages(p, cmd.args)
      label = m.app_history_import_project()
      break
    case 'create_sequence_from_submission':
      label = createGroupFromSubmission(p, cmd.args, {
        db: db(),
        readSubmission,
        getAsset,
        referencedAssetHashes,
        planSubmissionRestore,
        store,
        createId: randomUUID
      }).label
      break
    case 'set_sequence_text':
    case 'clear_sequence_text':
    case 'set_common_value':
    case 'set_presentation_numbering':
      label = applyPresentationCommand(p, cmd, { card, source, Conflict })
      break
    case 'delete_page': {
      const { pageId, pageIds } = cmd.args
      if (!pageId === !pageIds) throw Error(m.app_db_missing_or_duplicate())
      const titles = deletePages(p, pageIds ?? [pageId!])
      label =
        titles.length === 1
          ? m.app_history_deleted_slide({ title: titles[0] })
          : m.app_history_deleted_slides({ count: titles.length })
      break
    }
    case 'set_page_archived': {
      card(p, cmd.args.pageId).archived = cmd.args.archived
      label = cmd.args.archived ? m.app_history_archived_slide() : m.app_history_unarchived_slide()
      break
    }
    case 'import_pages': {
      const batch = prepareImport(cmd.args)
      if (!batch.valid)
        throw Error(
          m.app_db_import_check_failed({
            details: batch.failures.map((f) => f.path + ': ' + f.message).join('; ')
          })
        )
      const sql = db(),
        pageIds: string[] = []
      for (const asset of batch.assets) putAsset(sql, p.id, asset.path, asset.bytes)
      for (const page of batch.pages) {
        const id = randomUUID()
        const { html, css, js } = page
        const version = store(p.id, id, { title: page.title.slice(0, 140), notes: '', html, css, js })
        const i = p.pages.length
        p.pages.push({
          id,
          title: page.title.slice(0, 140),
          version,
          x: (i % 4) * 372,
          y: Math.floor(i / 4) * 238
        })
        pageIds.push(id)
      }
      importResult = { pageIds }
      label = m.app_history_html_added({ count: pageIds.length })
      break
    }
    case 'set_page_size': {
      const { pageIds, pageSize } = cmd.args
      const size = pageSize && resolveSize(pageSize)
      const base = pageSizeOf(p)
      if (!pageIds) {
        if (!size) throw Error(m.size_select_pages())
        if (sameSize(base, size) && p.pages.every((page) => !page.pageSize)) return { project: p }
        p.pageSize = size
        for (const page of p.pages) delete page.pageSize
      } else {
        const targets = new Set(pageIds)
        if (targets.size !== pageIds.length) throw Error(m.app_db_slide_duplicated())
        const pages = p.pages.filter((page) => targets.has(page.id))
        if (pages.length !== targets.size) throw Error(m.app_slide_missing())
        const override = size && !sameSize(base, size) ? size : undefined
        if (
          pages.every((page) =>
            override ? page.pageSize && sameSize(page.pageSize, override) : !page.pageSize
          )
        )
          return { project: p }
        for (const page of pages) {
          if (override) page.pageSize = override
          else delete page.pageSize
        }
      }
      label = m.size_history()
      break
    }
    case 'rename_project':
      p.title = cmd.args.title
      label = m.app_history_title_changed()
      break
    case 'add_page': {
      const before = p.order.slice()
      const a = cmd.args,
        title = a.title ?? m.app_db_new_slide(),
        s = p.type === 'resume'
          ? resumeTemplate(title)
          : blank(
              title,
              a.css === undefined && a.html === undefined
                ? (name, bytes) => putAsset(db(), p.id, name, bytes).hash
                : undefined
            )
      append(
        p,
        {
          title: s.title,
          html: a.html ?? s.html,
          css: a.css ?? (a.html !== undefined ? '' : s.css),
          js: a.js ?? '',
          notes: a.notes ?? ''
        },
        a.index ?? insertionRange(p).end
      )
      if (a.pageSize) {
        const size = resolveSize(a.pageSize)
        if (!sameSize(size, pageSizeOf(p))) p.pages.at(-1)!.pageSize = size
      }
      placeInGroup(p, p.pages.at(-1)!, before)
      const rules = p.activeGroupId
        ? p.slideGroups.find((group) => group.id === p.activeGroupId)?.rules
        : p.defaultRules
      assertGroupOrder({ ...p, order: before }, p.order)
      validateOrder(p, p.order, rules)
      enforceDependencies(p, p.order, rules)
      label = m.app_history_slide_added()
      break
    }
    case 'patch_page': {
      const a = cmd.args,
        c = card(p, a.pageId),
        old = source(c.version)
      if (a.expectedVersion !== undefined && a.expectedVersion !== c.version)
        throw new Conflict(m.app_db_slide_changed())
      const { html, css, js } = a.operations?.length
        ? applyPageDocumentOperations(createPageSource(old), a.operations).document
        : old
      const s = { title: a.title ?? old.title, notes: a.notes ?? old.notes, html, css, js }
      if (JSON.stringify(old) === JSON.stringify(s)) return { project: p }
      const before = c.version
      c.title = s.title
      c.version = store(p.id, c.id, s)
      if (editor) learnFromEdit(db(), p.id, cmd.args, before, c.version)
      label = m.app_history_edited_slide({ title: c.title })
      break
    }
    case 'create_change_proposal':
      label = createChangeProposal(p, cmd.args.changes, proposalDependencies()).label
      break
    case 'apply_change_proposal':
      label = applyChangeProposal(p, cmd.args.proposalId, cmd.args.changeIds, proposalDependencies()).label
      break
    case 'set_page_visibility': {
      const c = card(p, cmd.args.pageId)
      c.visibility = cmd.args.visibility
      label = m.app_history_visibility({ title: c.title })
      break
    }
    case 'set_page_dependencies': {
      const { pageId, requires, companions } = cmd.args
      card(p, pageId)
      const dependencies = { ...p.dependencies, [pageId]: { requires, companions } }
      validateDependencyGraph(p, dependencies)
      p.dependencies = dependencies
      label = m.app_history_dependencies({ title: card(p, pageId).title })
      break
    }
    case 'set_order': {
      const order = validOrder(p, cmd.args.order)
      const rules = p.activeGroupId
        ? p.slideGroups.find((g) => g.id === p.activeGroupId)?.rules
        : p.defaultRules
      // Reordering an existing named presentation keeps its membership and every other
      // presentation intact. Enforce stack boundaries, but do not pin shared slides to board slots.
      const existing = new Set(p.order)
      const localOrder =
        p.activeGroupId &&
        !cmd.args.followOrder &&
        order.length === p.order.length &&
        order.every((id) => existing.has(id))
      assertGroupOrder(localOrder ? { ...p, slideGroups: [] } : p, order)
      enforceDependencies(p, order, rules)
      validateOrder(p, order, rules)
      if (cmd.args.followOrder) {
        const ids = new Set(order)
        if (ids.size !== p.order.length || !p.order.every((id) => ids.has(id)))
          throw Error(m.app_db_reorder_only())
        followOrder(p, order)
      }
      p.order = order
      label = m.app_history_slide_order()
      break
    }
    case 'transfer_group_page': {
      const next = transferGroupPage(p, cmd.args)
      Object.assign(p, next)
      label = m.app_history_slide_to_group()
      break
    }
    case 'detach_page': {
      const { pageId, stackId, position } = cmd.args
      const c = card(p, pageId)
      if (position && c.locked) throw Error(m.app_locked_position())
      if (stackId) {
        const stack = p.stacks?.find((s) => s.id === stackId)
        if (!stack?.pageIds.includes(pageId)) throw Error(m.app_db_slide_outside_stack())
        const next = unstackOrder(p, stack.pageIds, pageId)
        if (next !== p.order) {
          const rules = p.activeGroupId
            ? p.slideGroups.find((g) => g.id === p.activeGroupId)?.rules
            : p.defaultRules
          validateOrder(p, next, rules)
          enforceDependencies(p, next, rules)
          if (!position) followOrder(p, next)
          p.order = next
        }
        stack.pageIds = stack.pageIds.filter((id) => id !== pageId)
        if (stack.pageIds.length < 2) p.stacks = p.stacks?.filter((s) => s.id !== stack.id)
        label = m.app_history_removed_from_stack()
      } else {
        Object.assign(p, detachGroupPage(p, pageId, position, cmd.args.groupId))
        label = m.app_history_removed_from_group()
      }
      if (stackId && position) Object.assign(c, position, { pinned: true })
      break
    }
    case 'arrange_pages': {
      p.pages = arrangeUnlocked(p.pages, p.order)
      for (const c of p.pages) delete c.pinned
      label = m.app_history_arranged_canvas()
      break
    }
    case 'set_pages_locked': {
      const { pageIds, locked } = cmd.args
      if (new Set(pageIds).size !== pageIds.length) throw Error(m.app_db_slide_duplicated())
      for (const id of pageIds) card(p, id).locked = locked
      label = m.app_history_artboard_lock({
        count: pageIds.length,
        action: locked ? m.app_history_locked() : m.app_history_unlocked()
      })
      break
    }
    case 'move_page': {
      const c = card(p, cmd.args.pageId)
      if (c.locked && (c.x !== cmd.args.x || c.y !== cmd.args.y))
        throw Error(m.app_db_locked_artboard({ title: c.title }))
      c.x = cmd.args.x
      c.y = cmd.args.y
      c.pinned = true
      label = m.app_history_moved_slide({ title: c.title })
      break
    }
    case 'move_pages': {
      const byId = new Map(p.pages.map((page) => [page.id, page]))
      const seen = new Set<string>()
      for (const pos of cmd.args.positions) {
        if (seen.has(pos.pageId)) throw Error(m.app_db_slide_duplicated())
        seen.add(pos.pageId)
        const c = byId.get(pos.pageId)
        if (!c) throw Error(m.app_db_slide_outside_project())
        if (c.locked && (c.x !== pos.x || c.y !== pos.y))
          throw Error(m.app_db_locked_artboard({ title: c.title }))
        c.x = pos.x
        c.y = pos.y
        c.pinned = true
      }
      label = m.app_history_moved_slides({ count: seen.size })
      break
    }
    case 'create_board_group': {
      const { name, pageIds } = cmd.args
      if (new Set(pageIds).size !== pageIds.length) throw Error(m.app_db_slide_duplicated())
      for (const id of pageIds) card(p, id)
      if ((p.stacks ?? []).some((stack) => stack.pageIds.some((id) => pageIds.includes(id))))
        throw Error(m.app_db_slide_already_stacked())
      ;(p.stacks ??= []).push({ id: randomUUID(), name, pageIds: [...pageIds], collapsed: false })
      label = m.app_history_stack_created({ name })
      break
    }
    case 'set_board_group_collapsed':
    case 'remove_board_group': {
      const stack = p.stacks?.find((g) => g.id === cmd.args.groupId)
      if (!stack) throw Error(m.app_db_stack_missing())
      if (cmd.name === 'set_board_group_collapsed') {
        stack.collapsed = cmd.args.collapsed
        label = m.app_history_stack_toggle({
          name: stack.name,
          action: stack.collapsed ? m.app_history_collapsed() : m.app_history_expanded()
        })
      } else {
        p.stacks = p.stacks!.filter((g) => g.id !== stack.id)
        label = m.app_history_unstacked({ name: stack.name })
      }
      break
    }
    case 'insert_pages_into_sequence': {
      const { sequenceId: groupId, pageIds, index } = cmd.args
      if (new Set(pageIds).size !== pageIds.length) throw Error(m.app_db_slide_duplicated())
      for (const id of pageIds) card(p, id)
      const { slideGroup, order: current, rules } = sequenceState(p, groupId)
      if (index > current.length) throw Error(m.app_insertion_outside_group())
      const present = new Set(current)
      const inserted = pageIds.filter((id) => !present.has(id))
      const skipped = pageIds.filter((id) => present.has(id))
      const next = [...current.slice(0, index), ...inserted, ...current.slice(index)]
      assertGroupOrder({ ...p, activeGroupId: groupId ?? undefined, order: current }, next)
      validateOrder(p, next, rules)
      enforceDependencies(p, next, rules)
      insertion = { inserted, skipped }
      if (!inserted.length) return { project: p, extras: extras() }
      setSequenceOrder(p, slideGroup, next)
      label = m.app_history_inserted_slides({ count: inserted.length })
      break
    }
    case 'set_sequence_rules': {
      const { sequenceId: groupId, rules } = cmd.args
      const { slideGroup, order: current } = sequenceState(p, groupId)
      const next = validOrder(p, cmd.args.order ?? current)
      validateOrder(p, next, rules)
      enforceDependencies(p, next, rules)
      if (slideGroup) slideGroup.rules = rules
      else p.defaultRules = rules
      setSequenceOrder(p, slideGroup, next)
      label = m.app_history_group_rules()
      break
    }
    case 'set_compositions': {
      const existing = new Set(p.compositions?.map((c) => c.id))
      const groups = new Set(p.slideGroups.map((g) => g.id))
      p.compositions = cmd.args.compositions.map(({ id, name, job, groupIds, pageIds }) => {
        if (id && !existing.delete(id)) throw Error(m.app_group_missing())
        if (groupIds.some((key) => !groups.has(key))) throw Error(m.app_group_missing())
        if ((!groupIds.length && !pageIds) || new Set(groupIds).size !== groupIds.length)
          throw Error(m.app_db_missing_or_duplicate())
        return {
          id: id ?? randomUUID(), name, job: job ?? '', groupIds,
          ...(pageIds && { pageIds: validOrder(p, pageIds) })
        }
      })
      label = m.editor_submissions_tab()
      break
    }
    case 'save_sequence': {
      const a = cmd.args
      const order = validOrder(p, a.order ?? p.order)
      validateOrder(p, order, a.rules)
      enforceDependencies(p, order, a.rules)
      const nextGroupIds = [...new Set(a.nextGroupIds)]
      const existing = new Set(p.slideGroups.map((group) => group.id))
      if (nextGroupIds.some((id) => !existing.has(id))) throw Error(m.app_group_missing())
      p.slideGroups.unshift({
        ...(nextGroupIds.length ? { nextGroupIds } : {}),
        id: randomUUID(),
        name: a.name,
        job: a.job ?? '',
        order,
        ...(a.rules ? { rules: a.rules } : {})
      })
      if (a.apply) activateGroup(p, p.slideGroups[0].id)
      label = m.app_history_group_saved({ name: a.name })
      break
    }
    case 'load_sequence': {
      activateGroup(p, cmd.args.sequenceId)
      label = m.app_history_group_switched()
      break
    }
    case 'set_sequence_links': {
      const group = p.slideGroups.find((g) => g.id === cmd.args.sequenceId)
      const ids = [...new Set(cmd.args.nextGroupIds)]
      const destinations = new Set(p.slideGroups.filter((g) => g !== group).map((g) => g.id))
      if (!group || ids.some((id) => !destinations.has(id))) throw Error(m.app_group_missing())
      if (ids.length) group.nextGroupIds = ids
      else delete group.nextGroupIds
      label = m.app_history_group_saved({ name: group.name })
      break
    }
    case 'rename_sequence':
    case 'remove_sequence': {
      const slideGroup = p.slideGroups.find((s) => s.id === cmd.args.sequenceId)
      if (!slideGroup) throw Error(m.app_group_missing())
      if (cmd.name === 'rename_sequence') {
        slideGroup.name = cmd.args.name
        label = m.app_history_group_renamed()
      } else {
        if (slideGroup.id === p.activeGroupId) activateGroup(p, null)
        for (const item of p.compositions ?? []) {
          item.groupIds = item.groupIds.filter((id) => id !== slideGroup.id)
          if (!item.groupIds.length && !item.pageIds) item.pageIds = slideGroup.order.slice()
        }
        p.slideGroups = p.slideGroups.filter((s) => s.id !== slideGroup.id)
        for (const group of p.slideGroups) {
          if (!group.nextGroupIds?.includes(slideGroup.id)) continue
          group.nextGroupIds = group.nextGroupIds.filter((id) => id !== slideGroup.id)
          if (!group.nextGroupIds.length) delete group.nextGroupIds
        }
        label = m.app_history_group_deleted({ name: slideGroup.name })
      }
      break
    }
    case 'undo':
    case 'redo':
    case 'restore': {
      const a =
        cmd.name === 'restore'
          ? cmd.args
          : { revision: historyTarget(db(), p.id, cmd.name), pageId: undefined }
      const prev = readProject(p.id, a.revision)
      if (a.pageId) {
        const from = card(prev, a.pageId)
        const historicalSize = pageSizeOf(prev, from)
        const restored =
          from.pageSize || sameSize(historicalSize, pageSizeOf(p))
            ? from
            : { ...from, pageSize: historicalSize }
        const targetIndex = p.pages.findIndex((c) => c.id === a.pageId)
        if (targetIndex >= 0) p.pages[targetIndex] = restored
        else p.pages.push(restored)
      } else {
        const revision = p.revision
        for (const key of Object.keys(p)) delete (p as unknown as Record<string, unknown>)[key]
        Object.assign(p, prev, { revision })
      }
      if (cmd.name === 'undo') label = m.app_history_undo()
      else if (cmd.name === 'redo') label = m.app_history_redo()
      else
        label = m.app_history_restored({
          target: a.pageId ? m.app_history_slide() : m.app_history_project(),
          revision: a.revision
        })
      break
    }
    case 'save_project':
      label = m.app_history_manual_save()
      break
  }
  p.updated = Date.now()
  const kind =
    cmd.name === 'save_project' ? 'save' : cmd.name === 'undo' || cmd.name === 'redo' ? cmd.name : 'draft'
  return { project: checkpoint(p, label, kind), extras: extras() }
}
