<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { api } from '../../../client'
  type Citation={pageId:string;version:number;field:'body'|'notes';start:number;end:number;quote:string}
  type Result={status:'ready';version:number;sentences:{text:string;sources:Citation[]}[]} | {status:'missing'|'stale'|'unavailable';message:string}
  let {projectId,pageId,version}:{projectId:string;pageId:string;version:number}=$props()
  let result=$state<Result>(), busy=$state(false), error=$state('')
  async function load(id:string,page:string,expectedVersion:number) {
    try {
      const data = await api<Result>('get_wiki_summary', { projectId: id, pageId: page, scope: 'editor' })
      if (id === projectId && page === pageId && expectedVersion === version) result = data
    }
    catch(e){if(id===projectId && page===pageId && expectedVersion===version) error=e instanceof Error?e.message:String(e)}
  }
  $effect(()=>{const id=projectId,page=pageId,expectedVersion=version; result=undefined; error=''; void load(id,page,expectedVersion)})
  async function generate() {
    const id=projectId,page=pageId,expectedVersion=version; busy=true; error=''
    try {
      const data = await api<Result>('generate_wiki_summary', { projectId: id, pageId: page, scope: 'editor' })
      if (id === projectId && page === pageId && expectedVersion === version) result = data
    }
    catch(e){error=e instanceof Error?e.message:String(e)} finally {busy=false}
  }
</script>
<section aria-label={m.panel_summary()}>
  <h3>{m.panel_summary()}</h3>
  {#if result?.status === 'ready'}
    <ul>{#each result.sentences as sentence}<li>{sentence.text}<details><summary>{m.panel_citations()}</summary>{#each sentence.sources as source}<blockquote>{source.quote}</blockquote><small>{source.field === 'notes' ? m.panel_author() : m.panel_body()} · {m.panel_version({ version: source.version })} · {source.start}–{source.end}</small>{/each}</details></li>{/each}</ul>
  {:else if result}<p role="status">{result.message}</p>{:else}<p>{m.panel_checking_summary()}</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <button disabled={busy} onclick={generate}>{busy ? m.panel_generating() : result?.status === 'ready' ? m.panel_regenerate() : m.panel_generate()}</button>
</section>
<style>section{display:grid;gap:8px}h3,p,ul{margin:0}li+li{margin-top:8px}blockquote{margin:8px 0;padding-inline-start:10px;border-inline-start:2px solid #ccc}small{color:#666}button{justify-self:start}</style>
