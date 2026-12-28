<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { api } from '../../../client'
  import CopyPages from './CopyPages.svelte'
  import type { Project } from '../../../types'
  import type { previewCopy } from '../../../server/domains/library/copy-preview'
  type Preview = ReturnType<typeof previewCopy> & { token: string | null }
  let { target, sources, onCopied }: {target:Project; sources:Project[]; onCopied:(project:Project)=>void|Promise<void>}=$props()
  const options=$derived(sources.filter((source)=>source.id!==target.id).map((source)=>({id:`${source.id}:${source.revision}`,title:`${source.title} · ${m.panel_version({ version: source.revision })}`,pages:source.pages})))
  function selection(key:string,pageIds:string[]) {
    const source=sources.find((item)=>`${item.id}:${item.revision}`===key)
    if(!source)throw Error(m.panel_source_not_found())
    return {sourceProjectId:source.id,sourceRevision:source.revision,targetProjectId:target.id,targetRevision:target.revision,pageIds}
  }
  async function preview(key:string,pageIds:string[]) {
    try {
      return await api<Preview>('preview_copy_pages', selection(key, pageIds))
    } catch (e) {
      if (e instanceof Error && 'status' in e && e.status === 409) throw Error(m.panel_target_changed())
      throw e
    }
  }
  async function copy(key:string,pageIds:string[],token:string) {
    const input=selection(key,pageIds)
    const data = await api<Project>('copy_pages', {
      projectId: target.id,
      expectedRevision: input.targetRevision,
      sourceProjectId: input.sourceProjectId,
      sourceRevision: input.sourceRevision,
      pageIds,
      token
    }).catch((e) => {
      if (e instanceof Error && 'status' in e && e.status === 409) throw Error(m.panel_preview_expired())
      throw e
    })
    await onCopied(data)
  }
</script>
<CopyPages projects={options} {preview} {copy} />
