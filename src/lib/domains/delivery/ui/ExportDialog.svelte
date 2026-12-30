<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import { api, downloadFile } from '../../../client'
  import { exportFraction, retryRead, waitForPoll, type Progress } from '../export-job'
  import type { ExportTarget } from '../export-target'
  import type { Project } from '../../../types'
  import { onDestroy } from 'svelte'
  import { exportSize, qualityScale, validExportSize, type ImageQuality } from '../../../page-format'
  type Issue = { pageId: string; severity: string; message: string }
  type Report = {
    verification: { bytes: number; pageCount: number }
    budget?: { overBy: number; setting?: { scale: number } }
  }
  type Exported = {
    fileId: string
    expires: number
    size: number
    actualFormat: string
    report: Report & { issues: Issue[] }
  }
  type Job = {
    jobId: string
    status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed'
    progress: Progress
    revision: number
    startedAtRevision: number
    result?: Exported
    error?: { message: string; details?: unknown }
    stale?: boolean
  }
  type Format = 'pdf' | 'png' | 'jpg'
  let {
    p,
    target
  }: {
    p: Project
    target: ExportTarget
  } = $props()
  const formats = [
    { value: 'pdf', label: 'PDF' },
    { value: 'png', label: 'PNG' },
    { value: 'jpg', label: 'JPG' }
  ] as const
  let format = $state<Format>('pdf'),
    // A PDF is vector unless asked to capture each slide as an image. Resume PDFs stay vector.
    asImage = $state(false),
    imageQuality = $state<ImageQuality | 'original'>('print'),
    limit = $state<number>()
  const resume = $derived(p.type === 'resume')
  const vector = $derived(format === 'pdf' && (resume || !asImage))
  const cards = $derived(new Map(p.pages.map((card) => [card.id, card])))
  const outputPages = $derived(target.pageIds.map((id) => cards.get(id)!).filter(Boolean))
  const scalable = $derived(!vector)
  // The same rule the server applies, so the pixel size shown is the size exported.
  const qualities = $derived(
    // Keeping the original images only exists for vector pages; image formats are captures.
    (vector ? (['print', 'web', 'original'] as const) : (['print', 'web'] as const)).map((value) => {
      const scale = qualityScale(p, outputPages, value === 'original' ? 'print' : value)
      const sizes = new Set<string>()
      for (const card of outputPages) {
        const { width, height } = exportSize(p, card, scale)
        sizes.add(width + ' × ' + height + ' px')
      }
      return {
        value,
        scale,
        label:
          value === 'original'
            ? m.export_quality_original()
            : value === 'print'
              ? m.export_quality_print()
              : m.export_quality_web(),
        // Vector pages keep text and shapes; only their photos follow the quality.
        short: vector
          ? value === 'original'
            ? m.export_short_vector_original()
            : value === 'print'
              ? m.export_short_vector_print()
              : m.export_short_vector_web()
          : (value === 'print' ? m.export_short_print : m.export_short_web)({
              size: sizes.size === 1 ? [...sizes][0] : m.size_mixed({ count: sizes.size })
            })
      }
    })
  )
  // Switching to an image format from 'original' falls back to print.
  const chosen = $derived(qualities.find((item) => item.value === imageQuality) ?? qualities[0])
  const scale = $derived(chosen.scale)
  // One line for the whole choice instead of a note under each row.
  const summary = $derived(
    (vector
      ? m.export_short_vector()
      : format === 'pdf'
        ? m.export_short_raster()
        : m.export_short_image({ format: format.toUpperCase() })) +
      ' · ' +
      chosen.short
  )
  const invalidScale = $derived(scalable && !outputPages.every((card) => validExportSize(p, card, scale)))
  let exportFile = $state<{ fileId: string; revision: number; expires: number }>()
  let expired = $state(false)
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  let destroyed = false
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
  let job = $state<Progress & { jobId: string }>()
  // One line per slide, however many checks it tripped.
  const flagged = $derived.by(() => {
    const bySlide = new Map<string, string[]>()
    for (const issue of issues) {
      const list = bySlide.get(issue.pageId) ?? []
      if (!list.includes(issue.message)) list.push(issue.message)
      bySlide.set(issue.pageId, list)
    }
    return [...bySlide].map(([id, messages]) => ({
      id,
      title: cards.get(id)?.title ?? id,
      messages
    }))
  })
  const fraction = $derived(job ? exportFraction(job, format === 'pdf' && !vector && limit != null) : 0)
  const stageLabel = $derived.by(() => {
    if (!job) return ''
    const { stage, completed, total } = job
    if (stage === 'rendering') return m.export_progress_rendering({ completed, total })
    if (stage === 'adjusting') return m.export_adjusting({ attempt: completed })
    if (stage === 'assembling') return m.export_progress_assembling()
    if (stage === 'verifying') return m.export_progress_verifying()
    if (stage === 'preparing_file' || stage === 'downloading') return m.export_progress_preparing()
    return m.export_progress_starting()
  })
  function release(fileId?: string) {
    if (fileId) void api('release_file', { fileId }).catch(() => {})
  }
  function reset() {
    error = ''
    clearTimeout(expiryTimer)
    expired = false
    if (!saving && !saved) release(exportFile?.fileId)
    if (downloadUrl) URL.revokeObjectURL(downloadUrl)
    downloadUrl = ''
    result = undefined
    issues = []
    exportFile = undefined
    saved = false
  }
  let controller: AbortController | undefined
  async function stopServer(projectId: string, jobId: string) {
    try {
      const state = await api<Job>('cancel_job', { projectId, jobId })
      release(state.result?.fileId)
    } catch {
      // Local cancellation is authoritative even if the server is unreachable.
    }
  }
  function cancelJob() {
    controller?.abort()
  }
  onDestroy(() => {
    destroyed = true
    cancelJob()
    reset()
  })
  async function generate() {
    if (busy || saving) return
    reset()
    if (invalidScale) return
    const sizeLimit = format === 'pdf' && limit != null ? Math.round(limit * 1_000_000) : undefined
    if (
      sizeLimit !== undefined &&
      (!Number.isSafeInteger(sizeLimit) || sizeLimit <= 0 || sizeLimit > 1_000_000_000)
    ) {
      error = m.gallery_size_error()
      return
    }
    const outputRevision = p.revision
    const projectId = p.id
    const selectedName = target.name
    controller = new AbortController()
    const { signal } = controller
    let pendingId: string | undefined
    let fileId: string | undefined
    busy = true
    job = undefined
    try {
      const starting = api<Job>('start_job', {
        task: {
          name: 'export_portfolio',
          args: {
            projectId: p.id,
            revision: outputRevision,
            // A whole group goes by its composition so the server keeps its order and sections.
            compositionId: target.compositionId,
            pageIds: target.group ? undefined : target.pageIds,
            format,
            sizeLimit,
            imageQuality: chosen.value === 'original' ? undefined : chosen.value,
            vector: vector && !resume ? true : undefined
          }
        }
      })
      // Keep the start request alive to learn which job to clean up, while
      // allowing the user to cancel immediately even on a slow connection.
      const stateReady = new Promise<Job>((resolve, reject) => {
        const abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        starting.then((created) => {
          signal.removeEventListener('abort', abort)
          if (signal.aborted) void stopServer(projectId, created.jobId)
          else resolve(created)
        }, reject)
      })
      let state = await stateReady
      pendingId = state.jobId
      signal.throwIfAborted()
      if (state.startedAtRevision !== outputRevision || state.revision !== outputRevision)
        throw Error(m.gallery_export_changed())
      while (state.status === 'queued' || state.status === 'running') {
        job = { jobId: state.jobId, ...state.progress }
        await waitForPoll(200, signal)
        const jobId = state.jobId
        state = await retryRead(
          (requestSignal) => api<Job>('get_job', { projectId, jobId }, false, requestSignal),
          signal,
          10000
        )
        signal.throwIfAborted()
      }
      pendingId = undefined
      if (state.status === 'cancelled') {
        error = m.export_cancelled()
        return
      }
      if (state.status === 'failed') {
        if (Array.isArray(state.error?.details)) issues = state.error.details as Issue[]
        throw Error(state.error?.message || m.gallery_export_error())
      }
      if (state.stale || !state.result) throw Error(m.gallery_export_changed())
      const data = state.result
      fileId = data.fileId
      job = { jobId: state.jobId, stage: 'downloading', completed: 1, total: 1 }
      const file = await retryRead(
        (requestSignal) => downloadFile(data.fileId, requestSignal),
        signal,
        120000
      )
      signal.throwIfAborted()
      if (file.size !== data.size) throw Error(m.app_render_file_check_failed())
      if (outputRevision !== p.revision) throw Error(m.gallery_export_changed())
      result = data.report
      issues = data.report.issues
      downloadUrl = URL.createObjectURL(file)
      exportFile = { fileId: data.fileId, revision: outputRevision, expires: data.expires }
      fileId = undefined
      expiryTimer = setTimeout(() => (expired = true), Math.max(0, data.expires - Date.now()))
      filename = selectedName + '.' + data.actualFormat
      if (!issues.length && !result?.budget?.overBy) {
        const download = document.createElement('a')
        download.href = downloadUrl
        download.download = filename
        download.click()
      }
    } catch (e) {
      if (signal.aborted) {
        if (!destroyed) error = m.export_cancelled()
        return
      }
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
      if (pendingId) void stopServer(projectId, pendingId)
      release(fileId)
      controller = undefined
      busy = false
      job = undefined
    }
  }
  async function saveSubmission() {
    if (exportFile?.revision !== p.revision || saving || saved || expired) return
    if (Date.now() >= exportFile.expires) {
      expired = true
      return
    }
    const { fileId } = exportFile
    saving = true
    error = ''
    saved = false
    try {
      await api('save_submission', {
        projectId: p.id,
        fileId,
        company,
        role,
        posting,
        _options: { requestId: fileId }
      })
      saved = true
      clearTimeout(expiryTimer)
    } catch (e) {
      if (exportFile && Date.now() >= exportFile.expires) expired = true
      else error = e instanceof Error ? e.message : m.gallery_submission_error()
    } finally {
      if (saved || destroyed) release(fileId)
      saving = false
    }
  }
  function retrySmaller() {
    if (chosen.value === 'web') asImage = true
    imageQuality = 'web'
    void generate()
  }
  const plurals = new Intl.PluralRules(getLocale())
  function slideCount(count: number) {
    return plurals.select(count) === 'one' ? m.gallery_one_slide({ count }) : m.gallery_slides({ count })
  }
  function choose(next: Format) {
    if (busy || saving || format === next) return
    format = next
    reset()
  }
</script>

<div class="stack export">
  <!-- Each row says what it is through its choices; the names stay for screen readers. -->
  <p class="target" title={target.label}>
    <span class="single">{target.label}</span>
    <span class="muted">{slideCount(outputPages.length)}</span>
  </p>
  <div class="segment wide" role="group" aria-label={m.gallery_format()}>
    {#each formats as item (item.value)}
      <button
        type="button"
        aria-pressed={format === item.value}
        disabled={busy || saving}
        onclick={() => choose(item.value)}
      >
        {item.label}
      </button>
    {/each}
  </div>
  <div class="segment wide" role="group" aria-label={m.export_quality()}>
    {#each qualities as item (item.value)}
      <button
        type="button"
        aria-pressed={chosen.value === item.value}
        disabled={busy || saving}
        onclick={() => {
          if (chosen.value === item.value) return
          imageQuality = item.value
          reset()
        }}
      >
        {item.label}
      </button>
    {/each}
  </div>
  <p class="helper summary">{summary}</p>
  {#if format === 'pdf' && !resume}
    <label class="check">
      <input type="checkbox" bind:checked={asImage} disabled={busy || saving} onchange={reset} />
      {m.export_pdf_as_image()}
      <span class="muted">{m.export_pdf_as_image_hint()}</span>
    </label>
  {/if}
  {#if format === 'pdf'}
    <details class="advanced">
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
      <p class="helper">{vector ? m.export_vector_limit() : m.export_image_limit()}</p>
    </details>
  {/if}
  {#if invalidScale}<p role="alert">{m.app_export_scale_error()}</p>{/if}
  {#if error}<p role="alert" class="error">{error}</p>{/if}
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
  {#if result?.budget?.overBy && vector && (chosen.value !== 'web' || !resume)}
    <button disabled={saving} onclick={retrySmaller}>
      {chosen.value === 'web' ? m.export_retry_raster() : m.export_retry_web()}
    </button>
  {/if}
  {#if flagged.length}
    <details class="issues" open={!result}>
      <summary>{m.export_warnings({ count: flagged.length })}</summary>
      <ul>
        {#each flagged as slide (slide.id)}<li>
            <strong class="single">{slide.title}</strong>
            <span class="muted">{slide.messages.join(' · ')}</span>
          </li>{/each}
      </ul>
    </details>
  {/if}
  {#if busy}
    <div class="progress" role="status" aria-live="polite">
      <div class="row">
        <span class="single">{stageLabel}</span>
        <span class="spacer"></span>
        <span class="muted">{Math.round(fraction * 100)}%</span>
      </div>
      <div
        class="bar"
        role="progressbar"
        aria-label={stageLabel || m.export_progress_starting()}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={Math.round(fraction * 100)}
      >
        <span style:transform="scaleX({fraction})"></span>
      </div>
      <button type="button" class="cancel" onclick={cancelJob}>{m.export_cancel()}</button>
    </div>
  {:else if result && downloadUrl && exportFile?.revision === p.revision}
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
      <a class="primary button" href={downloadUrl} download={filename}>
        {issues.length || result.budget?.overBy ? m.gallery_download_file() : m.gallery_download_again()}
      </a>
    </div>
    {#if saved}
      <p role="status">{m.gallery_submission_saved()}</p>
    {:else if expired}
      <p role="status" class="helper">{m.export_expired()}</p>
      <button disabled={saving} onclick={generate}>{m.export_regenerate()}</button>
    {:else}
      <p class="helper">
        {m.export_archive_until({ time: new Date(exportFile.expires).toLocaleTimeString(getLocale()) })}
      </p>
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
  {:else}
    <button class="primary" disabled={saving || invalidScale} onclick={generate}>
      {m.gallery_download_format({ format: format.toUpperCase() })}
    </button>
  {/if}
</div>

<style>
  .export {
    gap: 10px;
  }
  .segment.wide {
    display: flex;
    width: 100%;
  }
  .segment.wide button {
    flex: 1 1 0;
    min-width: 0;
    min-height: 40px;
    padding: 6px 8px;
    font-size: 14px;
    font-weight: 580;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .target {
    display: flex;
    gap: 8px;
    align-items: baseline;
    margin-block-start: -6px;
    font-size: 14px;
    font-weight: 580;
  }
  .target .muted {
    flex: none;
    font-weight: 500;
  }
  .check {
    display: flex;
    gap: 8px;
    align-items: center;
    font-size: 13px;
    font-weight: 580;
  }
  .check input {
    inline-size: 16px;
    block-size: 16px;
    margin: 0;
  }
  .check .muted {
    font-weight: 500;
  }
  .summary {
    font-size: 13px;
    margin-block: 2px 4px;
  }
  .result {
    flex-wrap: wrap;
    justify-content: space-between;
    font-size: 14px;
  }
  .result .button {
    display: inline-flex;
    align-items: center;
    min-height: 41px;
    padding-inline: 18px;
    border-radius: 10px;
    background: #19191c;
    color: white;
    font-weight: 600;
    text-decoration: none;
  }
  .result .button:hover {
    background: #353538;
  }
  summary {
    padding-block: 4px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 580;
  }
  .advanced input {
    margin-block-start: 8px;
  }
  .issues ul {
    display: grid;
    gap: 6px;
    max-height: 22dvh;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 4px 0 0;
    margin: 0;
    list-style: none;
    font-size: 13px;
  }
  .issues li {
    display: grid;
    gap: 1px;
  }
  .issues strong {
    font-weight: 600;
  }
  .error {
    color: var(--accent);
    font-size: 14px;
  }
  .progress {
    display: grid;
    gap: 8px;
    font-size: 14px;
  }
  .bar {
    height: 6px;
    border-radius: 3px;
    background: #ececf0;
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: #1d1d21;
    transform-origin: left;
    transition: transform 200ms ease-out;
  }
  @media (prefers-reduced-motion: reduce) {
    .bar span {
      transition: none;
    }
  }
  .cancel {
    justify-self: end;
    font-size: 13px;
    color: var(--muted);
  }
</style>
