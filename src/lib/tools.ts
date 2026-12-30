import { runtimeTools, type RuntimeCommand } from './commands/runtime.ts'
import { z } from 'zod'
import { resultSchema } from './commands/results.ts'
import { editorTools, type EditorCommand } from './commands/editor.ts'
import { memoryTools, type MemoryCommand } from './commands/memory.ts'
import { featureTools, type FeatureCommand } from './commands/features.ts'

export const tools = { ...editorTools, ...memoryTools, ...featureTools, ...runtimeTools }
export type Name = keyof typeof tools
export type Command = EditorCommand | MemoryCommand | FeatureCommand | RuntimeCommand
export type Profile = 'public' | 'standard' | 'management'
export type Mode = 'direct' | 'compact'
const name = z.string().min(1).max(128)
const args = z.record(z.string(), z.unknown()).optional()
export const requestId = z.string().trim().min(1).max(100)
const fields = z
  .array(z.string().max(256).regex(/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*){0,3}$/))
  .min(1)
  .max(64)
export const options = z.strictObject({
  requestId: requestId.optional(),
  dryRun: z.boolean().optional(),
  fields: fields.optional()
})
export const invocation = options.extend({ name, args })
export const discovery = {
  find_commands: {
    description:
      'Find available portfolio operations. Search by task or domain, or page through all commands.',
    schema: z.strictObject({
      query: z.string().max(500).optional(),
      offset: z.int().nonnegative().optional(),
      limit: z.int().min(1).max(100).optional()
    }),
    mutate: false
  },
  describe_command: {
    description: 'Read the exact input schema and effect of a portfolio command.',
    schema: z.strictObject({ name }),
    mutate: false
  },
  read_portfolio: {
    description: 'Before drafting a slide use get_editor_context with brief and read authoringMemory. Run one read-only operation after describe_command. Use fields to limit output, e.g. ["revision","pages.id","pages.title"].',
    schema: z.strictObject({ name, args, fields: fields.optional() }),
    mutate: false
  },
  change_portfolio: {
    description: 'Use authoringMemory before add_page or patch_page. Only direct editor changes train preferences. Run one change by exact command name and validated args. Check revision before editing. For project edits use fields ["id","revision"] for a short receipt.',
    schema: invocation,
    mutate: true
  }
}

const publicReads = new Set<Name>([
  'get_public_evidence',
  'search_memory',
  'get_page_context',
  'get_wiki',
  'get_wiki_summary'
])
export function allowed(key: string, profile: Profile, projectRestricted = false): key is Name {
  if (projectRestricted && key === 'create_project') return false
  if (!Object.hasOwn(tools, key)) return false
  if (profile === 'public') return publicReads.has(key as Name)
  return profile === 'management' || !tools[key as Name].privileged
}

export function effect(key: Name) {
  const edit = tools[key].mutate && Object.hasOwn(editorTools, key)
  return {
    mutation: tools[key].mutate,
    management: tools[key].privileged,
    dryRun: edit,
    requestId: edit || key === 'save_submission',
    destructive: [
      'update_authoring_memory',
      'delete_page',
      'remove_sequence',
      'remove_board_group',
      'restore',
      'update_skill_file'
    ].includes(key)
  }
}

function schemaFor(schema: z.ZodType, io: 'input' | 'output' = 'input') {
  const { $schema, ...json } = z.toJSONSchema(schema, { io })
  return json
}

function commandInput(name: Name, profile: Profile) {
  const tool = tools[name]
  const capabilities = effect(name)
  const base =
    profile === 'public' && 'scope' in tool.schema.shape
      ? tool.schema.extend({ scope: z.literal('public').optional() })
      : tool.schema
  const control = options.pick({
    fields: true,
    ...(capabilities.dryRun ? { dryRun: true as const } : {}),
    ...(capabilities.requestId ? { requestId: true as const } : {})
  })
  return {
    name,
    description: tool.description,
    inputSchema: schemaFor(base.extend({ _options: control.optional() }))
  }
}

export function describeCommand(name: Name, profile: Profile = 'standard') {
  return {
    ...commandInput(name, profile),
    resultSchema: schemaFor(resultSchema(name), 'output'),
    capabilities: effect(name)
  }
}

export function descriptors(mode: Mode = 'direct', profile: Profile = 'standard', projectRestricted = false) {
  if (mode === 'compact')
    return Object.entries(discovery)
      .map(([name, tool]) => ({
        name,
        description: tool.description,
        inputSchema: schemaFor(tool.schema),
        annotations: { readOnlyHint: !tool.mutate }
      }))
      .filter((t) => profile !== 'public' || t.annotations.readOnlyHint)
  return Object.keys(tools)
    .filter((key): key is Name => allowed(key, profile, projectRestricted))
    .sort()
    .map((key) => {
      const { mutation, destructive } = effect(key)
      return {
        ...commandInput(key, profile),
        annotations: { readOnlyHint: !mutation, destructiveHint: destructive }
      }
    })
}

const keywords = [
  [/workspace/, '워크스페이스 작업 공간 개인 피치덱 분리 workspace pitch deck'],
  [/set_page_size|create_project/, '대지 크기 프리셋 규격 용지 해상도 가로 세로 전체 개별 사이즈 변경 a3 a4 4:3 16:9 1920 1080'],
  [/export_portfolio/, '배율 해상도 화질 내보내기 PDF PNG JPG'],
  [/editor_context/, '선택 현재 실시간 동기화 변경 사용자 탭 미저장 맥락 슬라이드 ID 참조 조회'],
  [/file_|_chunk/, '파일 업로드 다운로드 청크'],
  [/job$/, '작업 진행률 취소'],
  [/create_project|list_projects/, '이력서 레쥬메 레주메 resume portfolio 문서'],
  [/board_layout/, '자동 배치 정렬 균등 분배'],
  [/memory|wiki|context|evidence/, '기억 증빙 근거 사례 역량 검색 지식 메모리 위키'],
  [/page|presentation|sequence|order|common/, '발표 슬라이드 페이지 순서 그룹 표지 문구'],
  [/copy|import|asset/, '복사 가져오기 자산'],
  [/asset/, '에셋 폰트 글꼴 이미지 영상 동영상 사진 비디오 font image video media'],
  [/move|arrange|board|locked/, '대지 이동 정렬 잠금'],
  [/skill/, '스킬 작성 지침'],
  [/submission|export|backup/, '제출 내보내기 백업 복원 출력'],
  [/job|recommend|requirement/, '공고 추천 매칭'],
  [/patch|change|set_|update/, '변경 수정 편집'],
  [/history|undo|redo|restore/, '기록 취소 복원'],
  [/set_sequence_text/, '기업별 회사별 지원사별 첫 장만 표지만 바꾸기 개별 문구 수정'],
  [/check_project_claims/, '근거 없는 수치 찾기 검증 수치 충돌 지표 검토'],
  [/preview_source_change|preview_common_change/, '영향 범위 미리보기 공통 문구']
] as const
export function findCommands(
  profile: Profile,
  { query = '', offset = 0, limit = 20 }: z.infer<typeof discovery.find_commands.schema>,
  projectRestricted = false
) {
  const words = query.trim().toLowerCase().split(/\s+/)
  const matches = Object.keys(tools)
    .filter((key): key is Name => allowed(key, profile, projectRestricted))
    .sort()
    .flatMap((name) => {
      const { description, mutate } = tools[name]
      const haystack = [
        name,
        description,
        ...keywords.filter(([pattern]) => pattern.test(name)).map(([, tags]) => tags)
      ]
        .join(' ')
        .toLowerCase()
      if (!words.every((word) => haystack.includes(word))) return []
      return [{ name, description, mutate }]
    })
  return {
    total: matches.length,
    commands: matches.slice(offset, offset + limit),
    next: offset + limit < matches.length ? offset + limit : undefined
  }
}
