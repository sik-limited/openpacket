<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { prepareSelection, type Proposal } from '../proposal'

  let { project, proposal, approve }: {
    project: { id: string; name: string; revision: number; versions: Record<string, string> }
    proposal: Proposal
    approve: (selection: { proposalId: string; projectId: string; expectedRevision: number; changeIds: string[] }) => void | Promise<void>
  } = $props()
  let selected: string[] = $state([])
  let error = $state('')
  let pending = $state(false)
  let lastProposal: string | undefined = $state()
  $effect(() => {
    if (proposal.id !== lastProposal) { selected = []; error = ''; lastProposal = proposal.id }
  })
  const validation = $derived(prepareSelection(proposal, selected, { revision: project.revision, versions: project.versions }))
  function toggle(id: string, checked: boolean) {
    selected = checked ? [...selected, id] : selected.filter((item) => item !== id)
    error = ''
  }
  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (pending) return
    if (project.id !== proposal.projectId) { error = m.panel_proposal_project_error(); return }
    const result = prepareSelection(proposal, selected, { revision: project.revision, versions: project.versions })
    if (!result.ok) { error = [result.reason, result.conflicts.join(', ')].filter(Boolean).join(' '); return }
    pending = true; error = ''
    try {
      await approve({ proposalId: proposal.id, projectId: project.id, expectedRevision: result.expectedRevision, changeIds: result.changes.map((change) => change.id) })
    } catch (cause) { error = cause instanceof Error ? cause.message : m.panel_approval_error() }
    finally { pending = false }
  }
  function display(payload: unknown) {
    if (typeof payload === 'string') return payload
    try { return JSON.stringify(payload, null, 2) ?? String(payload) } catch { return m.panel_changes_error() }
  }
</script>

<section aria-labelledby="change-review-title">
  <h2 id="change-review-title">{m.panel_review_changes()}</h2>
  <p>{project.name} · {m.panel_revisions({ base: proposal.expectedRevision, current: project.revision })}</p>
  <form onsubmit={submit}>
    <fieldset>
      <legend>{m.panel_select_changes()}</legend>
      {#each proposal.changes as change (change.id)}
        <article>
          <label>
            <input type="checkbox" checked={selected.includes(change.id)} onchange={(event) => toggle(change.id, event.currentTarget.checked)} />
            <strong>{change.pageId}</strong> · {m.panel_change({ id: change.id })}
          </label>
          <p>{m.panel_versions({ base: change.expectedVersion, current: project.versions[change.pageId] ?? m.panel_none() })}</p>
          {#if change.dependsOn.length}<p>{m.panel_dependencies({ items: change.dependsOn.join(', ') })}</p>{/if}
          <pre>{display(change.payload)}</pre>
        </article>
      {/each}
    </fieldset>
    {#if selected.length && !validation.ok}<p>{m.panel_selection_warning({ reason: validation.reason })} {validation.conflicts.join(', ')}</p>{/if}
    <p role="alert">{error}</p>
    <button type="submit" aria-disabled={pending}>{pending ? m.panel_approving() : m.panel_approve({ count: selected.length })}</button>
  </form>
</section>

<style>
  fieldset { border: 0; padding: 0; margin: 1rem 0; }
  article { border: 1px solid #aaa; border-radius: .5rem; padding: .75rem; margin-block: .75rem; }
  label { display: flex; align-items: center; gap: .5rem; min-height: 2rem; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  button { min-height: 2.75rem; }
</style>
