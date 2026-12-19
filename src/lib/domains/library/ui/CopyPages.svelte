<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  type Page = { id:string; title:string; version:string|number }
  type Project = { id:string; title:string; pages:Page[] }
  type Missing = {kind:string;id:string;referencedBy?:string;pageId?:string}
  type Preview = {missing:Missing[]; token:string|null}
  let { projects, preview, copy }: { projects:Project[]; preview:(projectId:string,pageIds:string[])=>Promise<Preview>; copy:(projectId:string,pageIds:string[],token:string)=>Promise<void> } = $props()
  let projectId=$state(''), selected:string[]=$state([]), result:Preview|undefined=$state(), error=$state(''), status=$state(''), busy=$state(false), requestId=$state(0)
  const project=$derived(projects.length === 1 ? projects[0] : projects.find((item)=>item.id===projectId))
  function reset() { selected=[]; result=undefined; error=''; status=''; requestId++ }
  function toggle(id:string,checked:boolean) {selected=checked?[...selected,id]:selected.filter((item)=>item!==id);result=undefined;error='';status='';requestId++}
  async function inspect() {
    if(busy)return
    if(!project || !selected.length){error=m.panel_copy_selection_required();return}
    const current=++requestId; busy=true;error='';status='';result=undefined
    try {const response=await preview(project.id,[...selected]);if(current===requestId) result=response}
    catch(e){if(current===requestId)error=e instanceof Error?e.message:m.panel_preview_error()}finally{busy=false}
  }
  async function submit() {
    if(busy || !project || !result?.token)return
    const token=result.token, ids=[...selected], sourceId=project.id;busy=true;error='';status=''
    try {await copy(sourceId,ids,token);status=m.panel_copy_success();result=undefined}
    catch(e){error=e instanceof Error?e.message:m.panel_copy_error()}finally{busy=false}
  }
  const kind=(value:string)=>({asset:m.panel_asset(),commonValue:m.panel_common_value(),relatedPage:m.panel_related_slide(),prerequisite:m.panel_prerequisite(),companion:m.panel_companion(),page:m.panel_slide()}[value] ?? value)
</script>
<section aria-label={m.panel_copy_title()}>
  {#if projects.length > 1}
  <label>{m.panel_source_project()}<select bind:value={projectId} onchange={reset} aria-disabled={busy}><option value="">{m.panel_choose_project()}</option>{#each projects as item (item.id)}<option value={item.id}>{item.title}</option>{/each}</select></label>
  {/if}
  {#if project}
    <fieldset><legend>{m.panel_copy_slides()}</legend>
      {#each project.pages as page (page.id)}<label><input type="checkbox" checked={selected.includes(page.id)} onchange={(event)=>toggle(page.id,event.currentTarget.checked)} /> {page.title} · {m.panel_version({ version: page.version })}</label>{/each}
    </fieldset>
    <button type="button" disabled={busy || !selected.length} onclick={inspect}>{busy?m.panel_processing():m.panel_preview_import()}</button>
  {/if}
  {#if result}
    <h3>{m.panel_preview_selection({ count: selected.length })}</h3>
    {#if result.missing.length}<p>{m.panel_missing_links()}</p><ul>{#each result.missing as item}<li>{kind(item.kind)}: {item.id}{item.referencedBy || item.pageId ? ` · ${m.panel_referenced_by({ source: item.referencedBy ?? item.pageId ?? '' })}` : ''}</li>{/each}</ul>
    {:else}<p>{m.panel_no_missing_links()}</p>{/if}
    <p>{m.panel_source_unchanged()}</p>
    {#if result.token}<button type="button" aria-disabled={busy} onclick={submit}>{m.panel_confirm_import()}</button>{:else}<p>{m.panel_resolve_missing()}</p>{/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}{#if status}<p role="status">{status}</p>{/if}
</section>
<style>fieldset{margin:0;padding:0;border:none;min-width:0}label{display:block;margin-block:.5rem}select{display:block;min-height:2.75rem;max-width:100%}button{min-height:2.75rem}</style>
