<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { untrack } from 'svelte'
  import { api } from '../../../client'
  import RecommendationReview from './RecommendationReview.svelte'
  import type { Project } from '../../../types'
  import type { reviewRecommendation } from '../../../server/domains/matching/recommendation'
  type Review = ReturnType<typeof reviewRecommendation> & { jobHash: string }
  type Link = {requirementId:string;evidenceId:string}
  type PublicEvidence = {id:string;claim:string;kind:string;pageId:string;sourceKind:string;version:string}
  let { project, pageId, confirm, onSaved }: {project:Project;pageId?:string;confirm?:(order:string[],revision:number)=>void|Promise<void>;onSaved?:(project:Project)=>void|Promise<void>} = $props()
  let job=$state(''),limit=$state(untrack(() => project.order.length)),busy=$state(false),error=$state(''),status=$state('')
  let result=$state<Review>(), available=$state<PublicEvidence[]>([]), links=$state<Link[]>([]), loadedJob=$state(''), loadedRevision=$state(0), generation=$state(0)
  const pageTitles = $derived(Object.fromEntries(project.pages.map(({ id, title }) => [id, title])))
  function clear() { generation++;result=undefined;available=[];links=[];loadedJob='';error='';status='' }
  async function review(event:SubmitEvent) {
    event.preventDefault(); if(busy)return
    const current=++generation, currentJob=job, revision=project.revision, projectId=project.id
    busy=true;error='';status='';result=undefined
    try {
      const [data, evidenceData] = await Promise.all([
        api<Review>('review_recommendation', {
          projectId, revision, job: currentJob, limit, target: pageId
        }),
        api<{ revision: number; evidence: PublicEvidence[] }>('get_public_evidence', { projectId })
      ])
      if(current!==generation)return
      const linkData = await api<{ revision: number; links: Link[] }>('get_requirement_links', { projectId, jobHash: data.jobHash })
      if(current!==generation)return
      if(evidenceData.revision!==revision || linkData.revision!==revision)throw Error(m.panel_project_changed())
      result=data;available=evidenceData.evidence.filter((item:PublicEvidence)=>item.sourceKind==='page');links=linkData.links;loadedJob=currentJob;loadedRevision=revision
    } catch (e) {
      if (current === generation) {
        error = e instanceof Error && 'status' in e && e.status === 409
          ? m.panel_project_changed()
          : e instanceof Error ? e.message : m.panel_recommendation_error()
      }
    } finally { busy = false }
  }
  function toggle(requirementId:string,evidenceId:string,checked:boolean) {
    links=checked?[...links,{requirementId,evidenceId}]:links.filter((item)=>item.requirementId!==requirementId || item.evidenceId!==evidenceId)
  }
  async function saveLinks() {
    if(busy || !result || job!==loadedJob)return
    busy=true;error='';status=''
    try {
      const data = await api<Project>('save_requirement_links', {
        projectId: project.id, expectedRevision: loadedRevision, job: loadedJob, links
      })
      result=undefined;loadedJob='';links=[];available=[]
      await onSaved?.(data);status=m.panel_links_saved()
    } catch (e) {
      error = e instanceof Error && 'status' in e && e.status === 409
        ? m.panel_project_changed()
        : e instanceof Error ? e.message : m.panel_link_error()
    } finally { busy = false }
  }
</script>
<section aria-label={m.panel_recommendations()}>
  <form onsubmit={review}>
    <label>{m.panel_job()}<textarea bind:value={job} oninput={clear} maxlength="100000"></textarea></label>
    <label>{m.panel_slide_limit()}<input type="number" min="1" max="5000" bind:value={limit} oninput={clear} required /></label>
    <button aria-disabled={busy}>{busy?m.panel_checking():m.panel_review_recommendations()}</button>
  </form>
  <p>{m.panel_linked_only()}</p>
  <p role="alert">{error}</p><p role="status">{status}</p>
  {#if result && loadedJob===job}
    <h3>{m.panel_link_evidence()}</h3>
    {#if !available.length}<p>{m.panel_no_evidence()}</p>{/if}
    {#each result.requirements as row (row.requirement.id)}
      <fieldset><legend>{row.requirement.text}</legend>
        {#each available as item (item.id)}
          <label><input type="checkbox" checked={links.some((link)=>link.requirementId===row.requirement.id && link.evidenceId===item.id)} onchange={(event)=>toggle(row.requirement.id,item.id,event.currentTarget.checked)} /> {pageTitles[item.pageId] ?? item.pageId} · {item.claim} · {m.panel_evidence_number({ id: item.id })}</label>
        {/each}
      </fieldset>
    {/each}
    <button type="button" aria-disabled={busy} onclick={saveLinks}>{m.panel_save_links()}</button>
    <RecommendationReview requirements={result.requirements} evidence={result.evidence} plan={result.plan} alternatives={result.alternatives} titles={result.titles} apply={confirm ? (order)=>confirm?.(order,result!.revision) : undefined} />
  {/if}
</section>
<style>form,label{display:grid;gap:.5rem}form{gap:.75rem}textarea{min-height:8rem}fieldset{margin-block:1rem}button{min-height:2.75rem}</style>
