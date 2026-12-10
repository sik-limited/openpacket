<script module lang="ts">
  import type { Slide, Card } from './types'
  export type InfoDraft = Pick<Slide & Card, 'version' | 'title' | 'notes'>
</script>

<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  let {
    slide,
    draft,
    update,
    save,
    saving
  }: {
    slide: InfoDraft
    draft?: InfoDraft
    update: (draft?: InfoDraft) => void
    save: () => void
    saving: boolean
  } = $props()
  const values = $derived(draft ?? slide)
  const conflict = $derived(values.version !== slide.version)
  function edit(title: string, notes: string) {
    update(
      !saving && title === slide.title && notes === slide.notes
        ? undefined
        : { version: values.version, title, notes }
    )
  }
</script>

<form
  onsubmit={(e) => {
    e.preventDefault()
    if (draft && !conflict && !saving) save()
  }}
>
  <label>
    {m.editor_title()}<input
      maxlength="140"
      value={values.title}
      oninput={(e) => edit(e.currentTarget.value, values.notes)}
      required
    />
  </label>
  <label>
    {m.editor_description()}<textarea
      maxlength="16000"
      rows="6"
      value={values.notes}
      oninput={(e) => edit(values.title, e.currentTarget.value)}></textarea>
  </label>
  {#if conflict}
    <p role="alert">{m.editor_info_changed()}</p>
    <button type="button" onclick={() => update()}>{m.editor_discard_info()}</button>
  {:else if !values.title.trim()}
    <p role="alert">{m.editor_title_required()}</p>
  {/if}
</form>

<style>
  form {
    display: grid;
    gap: 14px;
    padding: 6px 17px;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
  }
  label {
    font-size: 13px;
    color: #686873;
  }
  input,
  textarea {
    padding: 10px 12px;
    color: #19191c;
    font-weight: 450;
    font-size: 14px;
    background: #f6f6f8;
    line-height: 1.55;
  }
  button {
    white-space: normal;
  }
  textarea {
    resize: vertical;
  }
  @media (max-width: 650px) {
    input,
    textarea {
      font-size: 16px;
    }
  }
  p {
    font-size: 13px;
    color: #b23c25;
  }
</style>
