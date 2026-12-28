<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { onMount } from 'svelte'
  import { api } from '../../../client'
  import EvidenceEditor from './EvidenceEditor.svelte'
  import type { Evidence } from '../evidence'
  import type { Project } from '../../../types'
  type PageEvidence = { revision: number; pageVersion: string; evidence: Evidence[]; staleIds: string[] }
  let {
    projectId,
    pageId,
    revision,
    saved
  }: { projectId: string; pageId: string; revision: number; saved: (project: Project) => void } = $props()
  let data = $state<PageEvidence>()
  let error = $state(''),
    busy = $state(false)
  async function load() {
    busy = true
    error = ''
    try {
      data = await api<PageEvidence>('get_page_evidence', { projectId, pageId })
    } catch (e) {
      error = e instanceof Error ? e.message : m.panel_load_evidence_error()
    } finally {
      busy = false
    }
  }
  async function save(items: Evidence[], urlChecks: {id:string;available:boolean}[]) {
    if (!data) throw Error(m.panel_load_before_save())
    const value = await api<Project>('save_page_evidence', {
      projectId,
      pageId,
      expectedRevision: data.revision,
      items: items.map((item) => {
        if (item.source.kind === 'page') return item
        const { available: _available, checkedAt: _checkedAt, ...source } = item.source
        return { ...item, source }
      }),
      urlChecks
    })
    saved(value)
    await load()
  }
  onMount(() => {
    void load()
  })
</script>

{#if error}<p role="alert">{error}</p>{/if}
{#if data}
  {#if revision !== data.revision}<p role="status">
      {m.panel_reload_required()}
    </p>
    <button onclick={load} disabled={busy}>{m.panel_reload_evidence()}</button>{/if}
  {#if data.staleIds.length}<p role="status">
      {m.panel_stale_evidence({ count: data.staleIds.length })}
    </p>{/if}
  {#key data.revision}<EvidenceEditor
      {pageId}
      pageVersion={data.pageVersion}
      evidence={data.evidence}
      {save}
    />{/key}
{:else if busy}<p role="status">{m.panel_loading_evidence()}</p>{/if}
