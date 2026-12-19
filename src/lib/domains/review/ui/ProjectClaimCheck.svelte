<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { api } from '../../../client'
  import type { projectClaims } from '../../../server/domains/review/feature-inspection'
  type Result = ReturnType<typeof projectClaims>
  let {projectId,revision}:{projectId:string;revision:number}=$props()
  let busy=$state(false),error=$state('')
  let result=$state<Result>()
  async function check(){
    if(busy)return
    busy=true;error='';result=undefined
    try {
      result = await api<Result>('check_project_claims', { projectId, revision })
    }
    catch(e){error=e instanceof Error?e.message:m.panel_compare_error()}finally{busy=false}
  }
</script>
<section aria-label={m.panel_check_saved()}>
  <h2>{m.panel_check_saved()}</h2>
  <p>{m.panel_saved_help()}</p>
  <button type="button" aria-disabled={busy} onclick={check}>{busy?m.panel_comparing():m.panel_compare()}</button>
  {#if error}<p role="alert">{error}</p>{/if}
  <p role="status">{result?m.panel_saved_summary({ count: result.claimCount, conflicts: result.conflicts.length, reviews: result.reviews.length + result.unverified.length }):''}</p>
  {#if result}
    {#each [{title:m.panel_conflicts(),items:result.conflicts},{title:m.panel_review_context(),items:result.reviews}] as group}
      <h3>{group.title}</h3>
      {#each group.items as item}
        <article>
          <p>{item.reason}</p>
          {#each [item.leftId, item.rightId] as id (id)}
            {@const claim = result.claims[id]}
            <p>{m.panel_quote_location({ id: claim.pageId, version: claim.version, ...claim.location })}</p>
            <blockquote>{claim.original}</blockquote>
          {/each}
        </article>
      {:else}<p>{m.panel_none()}</p>{/each}
    {/each}
    <h3>{m.panel_review_source()}</h3>
    {#each result.unverified as item}<p>{item.pageId}: {item.reason}</p>{:else}<p>{m.panel_none()}</p>{/each}
  {/if}
</section>
<style>article{border:1px solid #aaa;border-radius:.5rem;padding:.75rem;margin-block:.75rem}blockquote{overflow-wrap:anywhere}</style>
