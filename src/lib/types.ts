import type { PageSize } from './page-format.ts'
export type { PageSize } from './page-format.ts'
import type { Evidence } from './domains/knowledge/evidence'
import type { TextOverride } from './domains/sequences/content'
import type { CommonValue } from './domains/sequences/template'
export type { TextOverride, CommonValue }
export interface Source {
  html: string
  css: string
  js: string
}
export interface Slide extends Source {
  title: string
  notes: string
}
export interface Card {
  pageSize?: PageSize
  // Editor-only. Stable while all page-specific rendering inputs are unchanged.
  previewKey?: string
  previewRevision?: number
  id: string
  title: string
  version: number
  x: number
  y: number
  pinned?: boolean
  archived?: boolean
  locked?: boolean
  visibility?: 'public' | 'internal' | 'review'
  origin?: { sourceProjectId:string; sourceRevision:number; sourcePageId:string; sourceVersion:number }
}
export interface BoardStack {
  id: string
  name: string
  pageIds: string[]
  collapsed: boolean
}
export interface SkillSnapshot {
  id: string
  name: string
  description: string
  source: 'repository' | 'personal'
  body: string
  hash: string
}
export interface SkillBinding {
  mode: 'inherit' | 'none' | 'skill'
  hash?: string
}
export interface AuthoringBindings {
  snapshots: Record<string, SkillSnapshot>
  defaultHash?: string
  pages: Record<string, SkillBinding>
}
export interface PageDependencies {
  requires: string[]
  companions: string[]
}
export interface OrderRules {
  required: string[]
  excluded: string[]
  fixed: { pageId: string; position: number }[]
}
export interface SubmissionComposition {
  id: string
  name: string
  job: string
  groupIds: string[]
  pageIds?: string[]
}
export interface SlideGroup {
  /** Board-only links from the last slide to other groups' first slides. */
  nextGroupIds?: string[]
  emptySlot?: { x: number; y: number; index: number }
  id: string
  name: string
  job: string
  order: string[]
  rules?: OrderRules
  overrides?: Record<string, TextOverride[]>
  numberCover?: boolean
  sourceSubmission?: { id: string; projectId: string; revision: number }
}
export interface ChangeProposal {
  id: string
  projectId: string
  expectedRevision: number
  changes: { id: string; pageId: string; expectedVersion: string; dependsOn: string[]; payload: unknown }[]
  applied?: string[]
}
export type ProjectType = 'portfolio' | 'resume'
export interface Project {
  pageSize: PageSize
  id: string
  type: ProjectType
  title: string
  revision: number
  updated: number
  pages: Card[]
  stacks?: BoardStack[]
  dependencies?: Record<string, PageDependencies>
  // Retained for reading history and old project backups.
  authoringSkills?: AuthoringBindings
  proposals?: ChangeProposal[]
  evidence?: Evidence[]
  requirementEvidence?: Record<string, {requirementId:string; evidenceId:string}[]>
  order: string[]
  activeGroupId?: string
  baseOrder?: string[]
  defaultRules?: OrderRules
  defaultOverrides?: Record<string, TextOverride[]>
  commonValues?: Record<string, CommonValue>
  coverPageId?: string
  defaultNumberCover?: boolean
  slideGroups: SlideGroup[]
  compositions?: SubmissionComposition[]
  sample: boolean
}
export interface Summary {
  id: string
  type: ProjectType
  title: string
  count: number
  updated: number
  cover: number
  sample: boolean
  revision: number
}
export type ScheduledProject = Pick<Summary, 'id' | 'title' | 'type' | 'revision'> & { deleteAt: number }
export type EditSource = 'editor' | 'webmcp' | 'mcp' | 'cli' | 'api'
export interface History {
  source: EditSource | 'unknown'
  command?: string
  revision: number
  at: number
  kind: 'draft' | 'save'
  label: string
  version?: number
}
export interface Article {
  id: string
  title: string
  body: string
  notes: string
  topics: string[]
}
export interface Proposal {
  order: string[]
  evidence: { id: string; reason: string }[]
  gaps: string[]
  engine: string
  revision: number
}
