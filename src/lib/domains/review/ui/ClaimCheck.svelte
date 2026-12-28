<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { api } from '../../../client'
  import type { Claim } from '../consistency'
  import type { checkClaims } from '../../../server/domains/review/claim-check'
  type Result = ReturnType<typeof checkClaims>
  let { claims }: { claims: Claim[] } = $props()
  let busy=$state(false), error=$state('')
  let result=$state<Result>()
  let checked=$state<Record<string, Claim>>({})
  async function check() {
    if(busy)return
    busy=true;error='';result=undefined
    try {
      const submitted = claims.map((claim) => ({ ...claim }))
      checked = Object.fromEntries(submitted.map((claim) => [claim.id, claim]))
      result = await api<Result>('check_claims', { claims: submitted })
    } catch(e){error=e instanceof Error?e.message:m.panel_compare_error()} finally{busy=false}
  }
</script>
<section aria-label={m.panel_check_outcomes()}>
  <h2>{m.panel_check_outcomes()}</h2>
  <p>{m.panel_compare_help({ count: claims.length })}</p>
  <button type="button" aria-disabled={busy} onclick={check}>{busy?m.panel_comparing():m.panel_compare()}</button>
  {#if error}<p role="alert">{error}</p>{/if}
  <p role="status">{result ? m.panel_claim_summary({ conflicts: result.conflicts.length, reviews: result.reviews.length }) : ''}</p>
  {#if result}
    {#each [{title:m.panel_conflicts(),items:result.conflicts},{title:m.panel_needs_review(),items:result.reviews}] as group}
      <h3>{group.title}</h3>
      {#each group.items as item}
        <article>
          <p>{item.reason}</p>
          <p>{checked[item.leftId].pageId}: <q>{checked[item.leftId].original}</q></p>
          <p>{checked[item.rightId].pageId}: <q>{checked[item.rightId].original}</q></p>
        </article>
      {:else}<p>{m.panel_none()}</p>{/each}
    {/each}
  {/if}
</section>
<style>article{border:1px solid #aaa;border-radius:.5rem;padding:.75rem;margin-block:.75rem}q{overflow-wrap:anywhere}</style>
