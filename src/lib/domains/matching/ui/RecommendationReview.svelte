<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import type { reviewRecommendation } from '../../../server/domains/matching/recommendation'
  type Review = ReturnType<typeof reviewRecommendation>
  let { requirements, evidence, plan, alternatives, titles, apply }: Pick<Review,
    'requirements' | 'evidence' | 'plan' | 'alternatives' | 'titles'
  > & { apply?:(order:string[])=>void|Promise<void> } = $props()
  let error=$state(''), pending=$state(false), status=$state('')
  const name=(id:string)=>titles[id] ?? id
  async function choose(order:string[]) {
    if(!apply || pending)return
    pending=true;error='';status=''
    try { await apply([...order]); status=m.panel_group_sent() }
    catch(e){error=e instanceof Error?e.message:m.panel_send_error()} finally{pending=false}
  }
</script>
<section aria-labelledby="recommendation-title">
  <h2 id="recommendation-title">{m.panel_review_recommendations()}</h2>
  <h3>{m.panel_requirements()}</h3>
  {#if !requirements.length}<p>{m.panel_no_requirements()}</p>{/if}
  {#each requirements as row (row.requirement.id)}
    <article>
      <h4>{row.requirement.kind === 'required' ? m.panel_required() : row.requirement.kind === 'preferred' ? m.panel_preferred() : m.panel_responsibilities()} · {row.requirement.text}</h4>
      <p>{#if row.requirement.start !== undefined && row.requirement.end !== undefined}{m.panel_job_range({ start: row.requirement.start, end: row.requirement.end })} · {/if}{row.status === 'included' ? m.panel_included() : row.status === 'elsewhere' ? m.panel_elsewhere() : m.panel_insufficient()}</p>
      {#if row.proposedStatus && row.proposedStatus !== row.status}
        <p>{row.proposedStatus === 'included' ? m.panel_in_proposed_group() : m.panel_outside_proposed_group()}</p>
      {/if}
      {#if row.evidenceIds.length}
        <ul>{#each row.evidenceIds as id (id)}
          {@const source = evidence[id]}
          <li>{name(source.pageId)}: <q>{source.quote}</q></li>
        {/each}</ul>
      {:else}<p>{m.app_evidence_for_requirement({ requirement: row.requirement.text })}</p>{/if}
    </article>
  {/each}
  <h3>{m.panel_group()}</h3>
  {#if plan.ok}
    <p>{m.panel_suggested_count({ count: plan.order.length })}</p><ol>{#each plan.order as id}<li>{name(id)}</li>{/each}</ol>
    {#if apply}<button type="button" aria-disabled={pending} onclick={()=>choose(plan.order)}>{m.panel_choose_group()}</button>{/if}
  {:else}
    <p role="alert">{m.panel_group_conflict({ reason: plan.reason })}{plan.minimum !== undefined ? ` · ${m.panel_minimum({ count: plan.minimum })}` : ''}</p>
    <p>{m.panel_current_group({ count: plan.order.length })}</p>
  {/if}
  {#if alternatives}
    <h3>{m.panel_replacement()}</h3>
    {#if alternatives.ok}
      {#each alternatives.options as option (option.id)}
        <article><h4>{name(option.id)}</h4><p>{m.panel_group_gained({ items: option.gained.length ? option.gained.join(', ') : m.panel_none() })}</p><p>{m.panel_group_lost({ items: option.lost.length ? option.lost.join(', ') : m.panel_none() })}</p><p>{m.panel_slide_gained({ items: option.pageGained.length ? option.pageGained.join(', ') : m.panel_none() })}</p><p>{m.panel_slide_lost({ items: option.pageLost.length ? option.pageLost.join(', ') : m.panel_none() })}</p>
          {#if apply}<button type="button" aria-disabled={pending} onclick={()=>choose(option.order)}>{m.panel_replace()}</button>{/if}
        </article>
      {/each}
    {:else}<p>{m.panel_replace_error({ reason: alternatives.reason })}</p>{/if}
  {/if}
  <p role="alert">{error}</p><p role="status">{status}</p>
</section>
<style>article{border:1px solid #aaa;border-radius:.5rem;padding:.75rem;margin-block:.75rem}button{min-height:2.75rem}q{overflow-wrap:anywhere}</style>
