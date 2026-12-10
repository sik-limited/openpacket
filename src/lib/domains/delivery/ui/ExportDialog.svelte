<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import { api, downloadFile } from '../../../client'
  import type { Card, Project } from '../../../types'
  import { onDestroy } from 'svelte'
  import { defaultScale, exportSize, scaleOptions, validExportSize } from '../../../page-format'
  type Visibility = NonNullable<Card['visibility']>
  type Issue = { pageId: string; severity: string; message: string }
  type Report = {
    verification: { bytes: number; pageCount: number }
    budget?: { overBy: number; setting?: { scale: number } }
  }
  let {
    p,
    pageId,
    setVisibility
  }: {
    p: Project
    pageId: string
    setVisibility: (pageId: string, value: Visibility) => Promise<Project>
  } = $props()
  let format = $state<'pdf' | 'png' | 'jpg'>('pdf'),
    scale = $state<number>(defaultScale),
    pageOnly = $state(false),
    limit = $state<number>()
  let reviewing = $state(false)
  let updating = $state(false)
  const cards = $derived(new Map(p.pages.map((card) => [card.id, card])))
  const outputPages = $derived((pageOnly ? [pageId] : p.order).map((id) => cards.get(id)!))
  const scalable = $derived(format !== 'pdf' || p.type !== 'resume')
  const scales = $derived(
    scaleOptions.map((value) => {
      const sizes = new Set<string>()
      for (const card of outputPages) {
        const { width, height } = exportSize(p, card, value)
        sizes.add(width + ' × ' + height + ' px')
      }
      return {
        value,
        label: sizes.size === 1 ? [...sizes][0] : m.size_mixed({ count: sizes.size }),
        allowed: outputPages.every((card) => validExportSize(p, card, value))
      }
    })
  )
  const invalidScale = $derived(scalable && !scales.some((item) => item.value === scale && item.allowed))
  const restricted = $derived(outputPages.filter((card) => card.visibility !== 'public').length)
  async function changeVisibility(id: string, input: HTMLSelectElement) {
    const value = input.value as Visibility
    input.value = cards.get(id)?.visibility ?? 'review'
    updating = true
    reset()
    try {
      await setVisibility(id, value)
    } catch (e) {
      error = e instanceof Error ? e.message : m.gallery_visibility_error()
    } finally {
      updating = false
    }
  }
  let exportFile = $state<{ fileId: string; revision: number }>()
  let company = $state(''),
    role = $state(''),
    posting = $state(''),
    saving = $state(false),
    saved = $state(false)
  let busy = $state(false),
    error = $state(''),
    downloadUrl = $state(''),
    filename = $state('')
  let issues = $state<Issue[]>([])
  let result = $state<Report>()
  function reset() {
    error = ''
    if (downloadUrl) URL.revokeObjectURL(downloadUrl)
    downloadUrl = ''
    result = undefined
    issues = []
    exportFile = undefined
    saved = false
  }
  const controller = new AbortController()
  onDestroy(() => {
    controller.abort()
    reset()
  })
  async function generate() {
    if (busy || updating || saving) return
    reset()
    if (restricted || invalidScale) return
    const sizeLimit = format === 'pdf' && limit != null ? Math.round(limit * 1_000_000) : undefined
    if (
      sizeLimit !== undefined &&
      (!Number.isSafeInteger(sizeLimit) || sizeLimit <= 0 || sizeLimit > 1_000_000_000)
    ) {
      error = m.gallery_size_error()
      return
    }
    const outputRevision = p.revision
    busy = true
    try {
      const data = await api<{ fileId: string; actualFormat: string; report: Report & { issues: Issue[] } }>(
        'export_portfolio',
        {
          projectId: p.id,
          revision: outputRevision,
          format,
          pageId: pageOnly ? pageId : undefined,
          sizeLimit,
          scale: scalable ? scale : undefined
        },
        false,
        controller.signal
      )
      const file = await downloadFile(data.fileId, controller.signal)
      if (controller.signal.aborted) return
      if (outputRevision !== p.revision) throw Error(m.gallery_export_changed())
      result = data.report
      issues = data.report.issues
      exportFile = { fileId: data.fileId, revision: outputRevision }
      downloadUrl = URL.createObjectURL(file)
      filename = (pageOnly ? (cards.get(pageId)?.title ?? p.title) : p.title) + '.' + data.actualFormat
      if (!issues.length && !result?.budget?.overBy) {
        const download = document.createElement('a')
        download.href = downloadUrl
        download.download = filename
        download.click()
      }
    } catch (e) {
      if (controller.signal.aborted) return
      if (
        e instanceof Error &&
        'status' in e &&
        e.status === 422 &&
        'details' in e &&
        Array.isArray(e.details)
      )
        issues = e.details
      error = e instanceof Error ? e.message : m.gallery_export_error()
    } finally {
      busy = false
    }
  }
  async function saveSubmission() {
    if (exportFile?.revision !== p.revision || saving || saved) return
    saving = true
    error = ''
    saved = false
    try {
      await api('save_submission', {
        projectId: p.id,
        fileId: exportFile.fileId,
        company,
        role,
        posting,
        _options: { requestId: exportFile.fileId }
      })
      saved = true
    } catch (e) {
      error = e instanceof Error ? e.message : m.gallery_submission_error()
    } finally {
      saving = false
    }
  }
  const plurals = new Intl.PluralRules(getLocale())
  function slideCount(count: number) {
    return plurals.select(count) === 'one' ? m.gallery_one_slide({ count }) : m.gallery_slides({ count })
  }
</script>

<div class="stack">
  {#if p.order.length !== 1 || p.order[0] !== pageId}
    <label>
      {m.gallery_scope()}<select bind:value={pageOnly} disabled={busy || saving || updating} onchange={reset}>
        <option value={false}>
          {m.gallery_current_group({ slides: slideCount(p.order.length) })}
        </option><option value={true}>
          {m.gallery_current_slide()}
        </option>
      </select>
    </label>
  {/if}
  <details bind:open={reviewing}>
    <summary class:required={restricted > 0}>
      {restricted ? m.gallery_review_visibility({ count: restricted }) : m.gallery_visibility()}
    </summary>
    {#if reviewing}
      <div class="visibility">
        {#each outputPages as card (card.id)}
          <label>
            <span class="single" title={card.title}>{card.title}</span>
            <select
              disabled={busy || updating || saving}
              value={card.visibility ?? 'review'}
              onchange={(e) => changeVisibility(card.id, e.currentTarget)}
            >
              <option value="review">{m.gallery_review_required()}</option>
              <option value="public">{m.gallery_public()}</option>
              <option value="internal">{m.gallery_internal()}</option>
            </select>
          </label>
        {/each}
      </div>
    {/if}
  </details>
  <label>
    {m.gallery_format()}<select bind:value={format} disabled={busy || saving || updating} onchange={reset}>
      <option value="pdf">PDF</option><option value="png">PNG</option><option value="jpg">JPG</option>
    </select>
  </label>
  {#if scalable}
    <label>
      {m.size_scale()}
      <select bind:value={scale} disabled={busy || saving || updating} onchange={reset}>
        {#each scales as item (item.value)}
          <option value={item.value} disabled={!item.allowed}>{item.value}× · {item.label}</option>
        {/each}
      </select>
    </label>
    {#if invalidScale}<p role="alert">{m.app_export_scale_error()}</p>{/if}
    {#if format === 'pdf'}<p class="helper">{m.size_pdf_note()}</p>{/if}
  {/if}
  {#if format === 'pdf'}
    <details>
      <summary>
        {limit != null
          ? m.gallery_size_limit_value({
              size: limit.toLocaleString(getLocale(), { maximumFractionDigits: 6 })
            })
          : m.gallery_size_limit()}
      </summary>
      <input
        aria-label={m.gallery_pdf_limit()}
        type="number"
        min="0"
        max="1000"
        step="any"
        bind:value={limit}
        disabled={busy || saving}
        oninput={reset}
        placeholder={m.gallery_megabytes()}
      />
    </details>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result?.budget?.setting && result.budget.setting.scale !== scale}
    <p class="helper">{m.size_actual_scale({ scale: result.budget.setting.scale })}</p>
  {/if}
  {#if result?.budget?.overBy}
    <p role="alert">
      {m.gallery_over_limit({
        size: (result.budget.overBy / 1_000_000).toLocaleString(getLocale(), { maximumFractionDigits: 6 })
      })}
    </p>
  {/if}
  {#if issues.length}
    <ul>
      {#each issues as issue}<li>
          {cards.get(issue.pageId)?.title ?? issue.pageId} · {issue.message}
        </li>{/each}
    </ul>
  {/if}
  {#if result && downloadUrl && exportFile?.revision === p.revision}
    <div class="row result">
      <span>
        {m.gallery_export_info({
          slides: slideCount(result.verification.pageCount),
          size: (result.verification.bytes / 1_000_000).toLocaleString(getLocale(), {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          })
        })}
      </span>
      <a href={downloadUrl} download={filename}>
        {issues.length || result.budget?.overBy ? m.gallery_download_file() : m.gallery_download_again()}
      </a>
    </div>
    {#if saved}
      <p role="status">{m.gallery_submission_saved()}</p>
    {:else}
      <details>
        <summary>{m.gallery_save_submission()}</summary>
        <div class="stack">
          <label>{m.gallery_company()}<input bind:value={company} maxlength="1000" /></label>
          <label>{m.gallery_role()}<input bind:value={role} maxlength="1000" /></label>
          <label>{m.gallery_posting()}<textarea bind:value={posting} maxlength="100000"></textarea></label>
          <button class="primary" disabled={saving} onclick={saveSubmission}>
            {saving ? m.gallery_saving() : m.gallery_store()}
          </button>
        </div>
      </details>
    {/if}
  {:else if !restricted}
    <button class="primary" disabled={busy || updating || saving || invalidScale} onclick={generate}>
      {busy ? m.gallery_generating() : m.gallery_download_format({ format: format.toUpperCase() })}
    </button>
  {/if}
</div>

<style>
  .required {
    color: var(--accent);
  }
  .result {
    flex-wrap: wrap;
    justify-content: space-between;
    font-size: 14px;
  }
  .result a {
    color: var(--accent);
  }
  summary {
    padding-block: 6px;
    cursor: pointer;
    font-size: 14px;
    font-weight: 580;
  }
  .visibility {
    max-height: 28dvh;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .visibility label {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding-block: 3px;
    font-size: 13px;
    font-weight: 500;
  }
  @media (max-width: 480px) {
    .visibility label {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .visibility select {
    font-size: 13px;
    padding: 7px;
  }
</style>
