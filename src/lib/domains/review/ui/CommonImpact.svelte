<script lang="ts">
 import { m } from '#lib/paraglide/messages.js'
 import { api } from '../../../client'
 import type { Project } from '../../../types'
 type Result = {
   revision: number
   results: {
     id: string | null
     name: string
     pageId: string
     status: 'affected' | 'masked' | 'unchanged' | 'conflict'
     reasons: string[]
   }[]
   unchangedSubmissions: string[]
 }
 let {project}:{project:Project}=$props()
 let key=$state(''),value=$state(''),busy=$state(false),error=$state('')
 let result=$state<Result>()
 const labels={affected:m.panel_affected(),masked:m.panel_masked(),unchanged:m.panel_unchanged(),conflict:m.panel_needs_review()}
 async function inspect(event:SubmitEvent){event.preventDefault();if(busy)return;busy=true;error='';result=undefined
  try {
    result = await api<Result>('preview_common_change', {
      projectId: project.id, revision: project.revision, key, value
    })
  }
  catch(e){error=e instanceof Error?e.message:m.panel_impact_error()}finally{busy=false}}
</script>
<section aria-label={m.panel_shared_impact()}>
 <h2>{m.panel_shared_impact()}</h2>
 <form onsubmit={inspect}><label>{m.panel_shared_key()}<input bind:value={key} required maxlength="500" /></label><label>{m.panel_new_value()}<textarea bind:value={value} maxlength="100000"></textarea></label><button aria-disabled={busy}>{busy?m.panel_checking():m.panel_check_impact()}</button></form>
 <p role="status">{result?m.panel_project_version({ revision: result.revision }):''}</p>{#if error}<p role="alert">{error}</p>{/if}
 {#if result}<ul>{#each result.results as item}<li>{item.name} · {project.pages.find(page=>page.id===item.pageId)?.title ?? item.pageId}: {labels[item.status]}{#each item.reasons as reason}<p>{reason}</p>{/each}</li>{:else}<li>{m.panel_no_shared_groups()}</li>{/each}</ul><p>{m.panel_unaffected({ count: result.unchangedSubmissions.length })}</p>{/if}
</section>
<style>form,label{display:grid;gap:.5rem}form{gap:.75rem}textarea{min-height:5rem}li{margin-block:.5rem}</style>
