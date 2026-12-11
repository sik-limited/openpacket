<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { untrack } from 'svelte'
  import { api } from '../../../client'
  import type { Project } from '../../../types'
  import type { Name } from '../../../tools'
  import type { ContentConflict } from '../content'
  const conflictReasons: Record<ContentConflict['reason'], string> = {
    stale: m.editor_conflict_stale(),
    missing: m.editor_conflict_missing(),
    ambiguous: m.editor_conflict_ambiguous(),
    unsupported: m.editor_conflict_unsupported(),
    overlap: m.editor_conflict_overlap()
  }
  type Inspection = {
    sourceVersion: number
    targets: { elementId: string; text: string }[]
    slots: { commonKey?: string; template?: string }[]
    overrides: { elementId: string; text: string }[]
    conflicts: ContentConflict[]
    error?: string
  }
  let {
    project,
    pageId,
    write
  }: {
    project: Project
    pageId: string
    write: (name: Name, args: Record<string, unknown>) => Promise<Project>
  } = $props()
  let groupId = $state(untrack(() => project.activeGroupId ?? '')),
    inspection = $state<Inspection>(),
    error = $state(''),
    busy = $state(false)
  let elementId = $state(''),
    text = $state(''),
    key = $state(''),
    value = $state(''),
    kind = $state('name'),
    caseId = $state(''),
    period = $state('')
  let slideGroup = $derived(project.slideGroups.find((s) => s.id === groupId))
  let numberCover = $derived(slideGroup ? !!slideGroup.numberCover : !!project.defaultNumberCover)
  $effect(() => {
    const revision = project.revision,
      id = project.id,
      page = pageId,
      groupKey = groupId || null
    void revision
    let live = true
    api<Inspection>('inspect_presentation_page', { projectId: id, pageId: page, sequenceId: groupKey })
      .then((result) => {
        if (live) inspection = result
      })
      .catch((e) => {
        if (live) error = e.message
      })
    return () => {
      live = false
    }
  })
  async function submit(name: Name, args: Record<string, unknown>) {
    busy = true
    error = ''
    try {
      await write(name, args)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
</script>

<section aria-label={m.editor_group_values()}>
  <h3>{m.editor_group_numbering()}</h3>
  <label>
    {m.editor_group()}
    <select bind:value={groupId}>
      <option value="">
        {m.editor_default_group()}
      </option>{#each project.slideGroups as group (group.id)}<option value={group.id}>
          {group.name}
        </option>{/each}
    </select>
  </label>
  {#if inspection}
    <p>
      {m.editor_source_slots({
        version: inspection.sourceVersion,
        count: inspection.slots.filter((slot) => slot.template).length
      })}
    </p>
    {#if inspection.conflicts.length}<p role="alert">
        {m.editor_text_conflicts({
          details: inspection.conflicts.map((c) => `${c.elementId} (${conflictReasons[c.reason]})`).join(', ')
        })}
      </p>{/if}
    {#if inspection.error}<p role="status">{inspection.error}</p>{/if}
    <label>
      {m.editor_target_text()}
      <select bind:value={elementId}>
        <option value="">{m.editor_choose()}</option>{#each inspection.targets as target}<option
            value={target.elementId}
          >
            {target.elementId} · {target.text.slice(0, 60)}
          </option>{/each}
      </select>
    </label>
    <label>{m.editor_replacement()} <textarea bind:value={text}></textarea></label>
    <button
      disabled={busy || !elementId}
      onclick={() =>
        submit('set_sequence_text', {
          sequenceId: groupId || null,
          pageId,
          elementId,
          sourceVersion: inspection!.sourceVersion,
          text
        })}
    >
      {m.editor_save_group()}
    </button>
    {#each inspection.overrides as item}<div>
        <span>{item.elementId}: {item.text}</span>
        <button
          disabled={busy}
          onclick={() =>
            submit('clear_sequence_text', { sequenceId: groupId || null, pageId, elementId: item.elementId })}
        >
          {m.editor_restore_text()}
        </button>
      </div>{/each}
  {/if}
  <label>
    {m.editor_cover()}
    <select
      value={project.coverPageId ?? ''}
      onchange={(e) =>
        submit('set_presentation_numbering', {
          sequenceId: groupId || null,
          coverPageId: e.currentTarget.value || null
        })}
    >
      <option value="">{m.editor_none()}</option>{#each project.pages as card (card.id)}<option
          value={card.id}
        >
          {card.title}
        </option>{/each}
    </select>
  </label>
  <label class="check">
    <input
      type="checkbox"
      disabled={busy}
      checked={numberCover}
      onchange={(e) =>
        submit('set_presentation_numbering', {
          sequenceId: groupId || null,
          numberCover: e.currentTarget.checked
        })}
    />
    {m.editor_number_cover()}
  </label>
  <h3>{m.editor_shared_values()}</h3>
  {#each Object.entries(project.commonValues ?? {}) as [name, entry]}<div>
      <strong>{name}</strong>: {entry.value}
      <button disabled={busy} onclick={() => submit('set_common_value', { key: name, value: null })}>
        {m.editor_delete()}
      </button>
    </div>{/each}
  <label>{m.editor_key()} <input bind:value={key} placeholder={m.editor_key_example()} /></label><label>
    {m.editor_value()} <input bind:value />
  </label>
  <label>
    {m.editor_type()}
    <select bind:value={kind}>
      <option value="name">{m.editor_name()}</option><option value="contact">
        {m.editor_contact()}
      </option><option value="link">{m.editor_link()}</option><option value="metric">
        {m.editor_metric()}
      </option>
    </select>
  </label>
  {#if kind === 'metric'}<label>{m.editor_case_id()} <input bind:value={caseId} /></label><label>
      {m.editor_period()} <input bind:value={period} />
    </label>{/if}
  <button
    disabled={busy || !key.trim() || (kind === 'metric' && (!caseId.trim() || !period.trim()))}
    onclick={() =>
      submit('set_common_value', { key, value, kind, ...(kind === 'metric' ? { caseId, period } : {}) })}
  >
    {m.editor_save_value()}
  </button>
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  section {
    display: grid;
    gap: 12px;
  }
  label {
    display: grid;
    gap: 4px;
  }
  .check {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    justify-self: start;
    gap: 8px;
    min-block-size: 28px;
  }
  .check input {
    inline-size: 16px;
    block-size: 16px;
    accent-color: var(--accent);
  }
  h3:not(:first-child) {
    border-block-start: 1px solid #e5e5e9;
    padding-block-start: 16px;
  }
  textarea {
    min-height: 70px;
  }
  button {
    justify-self: start;
  }
</style>
