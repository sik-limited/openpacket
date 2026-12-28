<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import type { Evidence, EvidenceSource, Visibility } from '../evidence'
  import { evidenceIssues } from '../validate-evidence'
  let { pageId, pageVersion, evidence, save }: { pageId:string; pageVersion:string; evidence:Evidence[]; save:(items:Evidence[],urlChecks:{id:string;available:boolean}[])=>void|Promise<void> } = $props()
  let urlChecks:Record<string,'confirmed'|'unavailable'|undefined>=$state({})
  let draft:Evidence[]=$state([]), lastKey=$state(''), error=$state(''), pending=$state(false), status=$state('')
  $effect(()=>{ const key=`${pageId}:${pageVersion}`; if(key!==lastKey){draft=JSON.parse(JSON.stringify(evidence.filter((item)=>item.source.pageId===pageId)));lastKey=key;urlChecks={};error='';status=''} })
  function add() { draft=[...draft,{id:crypto.randomUUID(),claim:'',kind:'case',visibility:'review',source:{kind:'page',pageId,version:pageVersion,start:0,end:0}}] }
  function setKind(index:number, kind:'page'|'file'|'url') {
    const source:EvidenceSource=kind==='page'?{kind,pageId,version:pageVersion,start:0,end:0}:kind==='file'?{kind,pageId,version:pageVersion,path:''}:{kind,pageId,version:pageVersion,url:''}
    delete urlChecks[draft[index].id]
    draft[index]={...draft[index],source}
  }
  async function submit(event:SubmitEvent) {
    event.preventDefault(); if(pending)return
    const problems=draft.flatMap((item,index)=>evidenceIssues(item).map((issue)=>m.panel_issue({ index: index + 1, issue })))
    if(new Set(draft.map((item)=>item.id)).size!==draft.length) problems.push(m.panel_duplicate_evidence())
    if(problems.length){error=problems.join(' ');return}
    pending=true;error='';status=''
    try { await save(JSON.parse(JSON.stringify(draft)),Object.entries(urlChecks).filter((entry)=>entry[1]!==undefined).map(([id,status])=>({id,available:status==='confirmed'}))); status=m.panel_evidence_saved() } catch(e) {error=e instanceof Error?e.message:m.panel_evidence_save_error()} finally {pending=false}
  }
</script>
<section aria-labelledby="evidence-editor-title">
  <h2 id="evidence-editor-title">{m.panel_evidence_title()}</h2>
  <p>{m.panel_evidence_slide({ id: pageId, version: pageVersion })}</p>
  <form onsubmit={submit}>
    <fieldset disabled={pending}><legend>{m.panel_edit_evidence()}</legend>
    {#each draft as item, index (item.id)}
      <fieldset>
        <legend>{m.panel_evidence_number({ id: index + 1 })}</legend>
        <label>{m.panel_claim()}<textarea bind:value={item.claim}></textarea></label>
        <label>{m.panel_kind()}<select bind:value={item.kind}><option value="case">{m.panel_case()}</option><option value="role">{m.panel_role()}</option><option value="technology">{m.panel_technology()}</option><option value="outcome">{m.panel_outcome()}</option><option value="decision">{m.panel_decision()}</option></select></label>
        <label><input type="checkbox" checked={!!item.outcome} onchange={(event)=>{item.outcome=event.currentTarget.checked?{caseId:'',metric:'',target:'',period:'',baseline:'',value:Number.NaN,unit:''}:undefined}} />{m.panel_include_metric()}</label>
        {#if item.outcome}
          <label>{m.panel_case_id()}<input bind:value={item.outcome.caseId} required maxlength="1000" /></label>
          <label>{m.panel_metric()}<input bind:value={item.outcome.metric} required maxlength="1000" /></label>
          <label>{m.panel_target()}<input bind:value={item.outcome.target} maxlength="1000" /></label>
          <label>{m.panel_period()}<input bind:value={item.outcome.period} maxlength="1000" /></label>
          <label>{m.panel_baseline()}<input bind:value={item.outcome.baseline} maxlength="1000" /></label>
          <label>{m.panel_value()}<input type="number" step="any" bind:value={item.outcome.value} required /></label>
          <label>{m.panel_unit()}<input bind:value={item.outcome.unit} maxlength="1000" /></label>
        {/if}
        <label>{m.panel_visibility()}<select value={item.visibility ?? 'review'} onchange={(event)=>{item.visibility=event.currentTarget.value as Visibility}}><option value="review">{m.panel_needs_review()}</option><option value="internal">{m.panel_internal()}</option><option value="public">{m.panel_public()}</option></select></label>
        {#if !item.visibility}<p>{m.panel_confirm_visibility()}</p>{/if}
        <label>{m.panel_source()}<select value={item.source.kind} onchange={(event)=>setKind(index,event.currentTarget.value as 'page'|'file'|'url')}><option value="page">{m.panel_source_page()}</option><option value="file">{m.panel_file()}</option><option value="url">{m.panel_url()}</option></select></label>
        <label>{m.panel_source_revision()}<input bind:value={item.source.version} /></label>
        {#if item.source.version !== pageVersion}<p>{m.panel_source_changed()}</p>{/if}
        {#if item.source.kind==='page'}
          <label>{m.panel_source_start()}<input type="number" min="0" step="1" bind:value={item.source.start} /></label>
          <label>{m.panel_source_end()}<input type="number" min="1" step="1" bind:value={item.source.end} /></label>
        {:else if item.source.kind==='file'}
          <label>{m.panel_local_path()}<input bind:value={item.source.path} /></label><p>{m.panel_path_private()}</p>
        {:else}<label>{m.panel_url()}<input type="url" bind:value={item.source.url} onchange={()=>{delete urlChecks[item.id]}} /></label>
          <label>{m.panel_manual_result()}<select value={urlChecks[item.id] ?? ''} onchange={(event)=>{urlChecks[item.id]=(event.currentTarget.value || undefined) as 'confirmed'|'unavailable'|undefined}}><option value="">{m.panel_keep_status()}</option><option value="confirmed">{m.panel_confirmed()}</option><option value="unavailable">{m.panel_unavailable()}</option></select></label>
          <p>{m.panel_url_help()}</p>{/if}
        {#if item.source.kind!=='page'}<p>{m.panel_verification_status({ status: item.source.available === false ? m.panel_unavailable() : item.source.available === true ? m.panel_confirmed() : m.panel_needs_review() })}{item.source.checkedAt ? ` · ${new Date(item.source.checkedAt).toLocaleString(getLocale())}` : ''}</p>{/if}
        {#if evidenceIssues(item).length}<ul>{#each evidenceIssues(item) as issue}<li>{issue}</li>{/each}</ul>{/if}
        <button type="button" onclick={()=>{delete urlChecks[item.id];draft=draft.filter((entry)=>entry.id!==item.id)}}>{m.panel_delete_evidence()}</button>
      </fieldset>
    {/each}
    <button type="button" onclick={add}>{m.panel_add_evidence()}</button>
    </fieldset>
    <button type="submit" aria-disabled={pending}>{pending?m.panel_saving():m.panel_save_evidence()}</button>
    <p role="alert">{error}</p><p role="status">{status}</p>
  </form>
</section>
<style>fieldset{margin-block:1rem}label{display:block;margin-block:.5rem}input,select,textarea{display:block;max-width:100%}button{min-height:2.75rem}</style>
