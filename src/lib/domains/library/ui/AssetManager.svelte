<script lang="ts">
  import { workspaceUrl } from '#lib/workspace-url.ts'
  import { m } from '#lib/paraglide/messages.js'
  import { getLocale } from '#lib/paraglide/runtime.js'
  import { onDestroy, onMount, untrack } from 'svelte'
  import { Download, File as FileIcon, Film, Image, Type } from '@lucide/svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { api, downloadFile, uploadFile } from '../../../client'
  import { saveDownload } from '../../delivery/download'
  import { assetAccept, assetLimit } from '../asset-formats'
  import { assetCode, assetReference, type ProjectAsset } from '../asset-snippets'

  let {
    projectId,
    droppedFiles,
    dragging,
    applyAsset
  }: { projectId: string; droppedFiles?: File[]; dragging: boolean; applyAsset: (asset: ProjectAsset) => Promise<void> } = $props()
  let assets = $state.raw<ProjectAsset[]>([])
  let loading = $state(true)
  let uploading = $state(false)
  let acting = $state(false)
  let message = $state('')
  let error = $state('')
  let failures = $state<{ filename: string; message: string }[]>([])
  const inputId = $props.id()
  const failedPreviews = new SvelteSet<string>()
  const controller = new AbortController()
  const pendingFiles: File[] = []
  let request = 0

  async function load() {
    const current = ++request
    loading = true
    try {
      const result = await api<{ assets: ProjectAsset[] }>('list_assets', { projectId }, false, controller.signal)
      if (current === request && !controller.signal.aborted) assets = result.assets
    } catch (e) {
      if (current === request && !controller.signal.aborted)
        error = e instanceof Error ? e.message : m.asset_action_failed()
    } finally {
      if (current === request) loading = false
    }
  }
  onMount(() => void load())
  onDestroy(() => controller.abort())

  async function upload() {
    uploading = true
    failures = []
    error = message = ''
    let saved = 0
    try {
      while (pendingFiles.length && !controller.signal.aborted) {
        const file = pendingFiles.shift()!
        let fileId: string | undefined
        try {
          const limit = assetLimit(file.name)
          if (!file.size) throw Error(m.asset_empty_file())
          if (file.size > limit) throw Error(m.asset_file_limit({ limit: limit / 1_000_000 }))
          fileId = await uploadFile(file, controller.signal)
          await api('upload_asset', { projectId, name: file.name, fileId }, false, controller.signal)
          fileId = undefined
          saved++
        } catch (e) {
          if (!controller.signal.aborted) failures.push({
            filename: file.name,
            message: e instanceof Error ? e.message : m.panel_asset_save_error()
          })
        } finally {
          if (fileId) release(fileId)
        }
      }
    } finally {
      uploading = false
    }
    if (saved && !controller.signal.aborted) {
      message = m.asset_saved({ count: saved })
      await load()
    }
  }

  function enqueue(files: File[]) {
    if (!files.length) return
    pendingFiles.push(...files)
    if (!uploading) void upload()
  }
  $effect(() => {
    const files = droppedFiles
    if (files?.length) untrack(() => enqueue(files))
  })

  function choose(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    enqueue(Array.from(input.files ?? []))
    input.value = ''
  }

  async function act(run: () => Promise<void>, success = '') {
    if (acting) return
    acting = true
    error = message = ''
    try {
      await run()
      if (!controller.signal.aborted) message = success
    } catch (e) {
      if (!controller.signal.aborted) error = e instanceof Error ? e.message : m.asset_action_failed()
    } finally {
      acting = false
    }
  }

  function copy(value: string) {
    void act(async () => navigator.clipboard.writeText(value), m.asset_copied())
  }

  function release(fileId: string) {
    void api('release_file', { fileId }).catch(() => {})
  }

  function download(asset: ProjectAsset) {
    void act(async () => {
      const { fileId } = await api<{ fileId: string }>('get_asset', { projectId, hash: asset.hash }, false, controller.signal)
      try {
        const blob = await downloadFile(fileId, controller.signal)
        if (!controller.signal.aborted)
          saveDownload(new Blob([blob], { type: 'application/octet-stream' }), asset.name)
      } finally {
        release(fileId)
      }
    })
  }
</script>

<div class="stack assets">
  <div class="pick" class:drop-ready={dragging}>
    <label for={inputId}>{m.asset_choose_files()}</label>
    <input id={inputId} type="file" accept={assetAccept} multiple data-focus aria-describedby={inputId + '-help'} onchange={choose} />
    <p class="helper" id={inputId + '-help'}>{m.asset_upload_limits()}</p>
  </div>
  <p class="helper status" role="status">{dragging ? m.asset_drop_files() : uploading ? m.asset_uploading() : message}</p>
  {#if error}<p class="warning" role="alert">{error}</p>{/if}
  {#if failures.length}
    <div class="warning" role="alert">
      <ul class="failures">
        {#each failures as failure}
          <li><strong>{failure.filename}</strong> · {failure.message}</li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if assets.length}
    <ul class="asset-list" aria-busy={loading}>
      {#each assets as asset (asset.hash)}
        {@const font = asset.mime.startsWith('font/')}
        <li class="asset">
          <div class="asset-preview" aria-hidden="true">
            {#if asset.mime.startsWith('image/')}
              {#if failedPreviews.has(asset.hash)}
                <Image size={20} />
              {:else}
                <img
                  src={workspaceUrl('/api/assets/' + encodeURIComponent(asset.hash) + '?' + new URLSearchParams({ projectId }))}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onerror={() => failedPreviews.add(asset.hash)}
                />
              {/if}
            {:else if asset.mime.startsWith('video/')}
              <Film size={20} />
            {:else if font}
              <Type size={20} />
            {:else}
              <FileIcon size={20} />
            {/if}
          </div>
          <div class="asset-name">
            <strong>{asset.name}</strong>
            <p class="helper">{asset.mime} · {m.panel_asset_bytes({ size: asset.size.toLocaleString(getLocale()) })}</p>
          </div>
          <div class="row asset-actions" role="group" aria-label={asset.name}>
            <button class="attach" type="button" aria-disabled={acting} onclick={() => act(() => applyAsset(asset), font ? m.asset_font_applied() : m.asset_media_inserted())}>
              {font ? m.asset_apply_font() : m.asset_insert_media()}
            </button>
            <button type="button" aria-disabled={acting} onclick={() => copy(assetCode(asset))}>
              {font ? m.asset_copy_css() : m.asset_copy_html()}
            </button>
            <button type="button" aria-disabled={acting} onclick={() => copy(assetReference(asset.hash))}>{m.asset_copy_reference()}</button>
            <button class="icon" type="button" aria-label={m.asset_download()} title={m.asset_download()} aria-disabled={acting} onclick={() => download(asset)}>
              <Download size={16} />
            </button>
          </div>
        </li>
      {/each}
    </ul>
  {:else if !loading && !uploading && !error}
    <p class="helper">{m.panel_assets_empty()}</p>
  {/if}
</div>

<style>
  .assets { gap: 10px; }
  .pick { display: grid; gap: 6px; min-width: 0; }
  .pick label { font-size: 14px; font-weight: 600; }
  .drop-ready { outline: 2px dashed var(--accent); outline-offset: 4px; border-radius: 6px; }
  input[type='file'] { max-width: 100%; min-width: 0; }
  .status:empty { margin: 0; }
  .asset-list, .failures { margin: 0; padding: 0; list-style: none; }
  .asset { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 4px 10px; padding-block: 10px; border-top: 1px solid var(--subtle); }
  .asset-preview { grid-row: span 2; width: 52px; height: 52px; display: grid; place-items: center; overflow: hidden; border-radius: 8px; background: var(--subtle); color: var(--muted); }
  .asset-preview img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .asset-name { min-width: 0; overflow-wrap: anywhere; }
  .asset-actions { flex-wrap: wrap; gap: 4px; }
  .asset-actions button { white-space: normal; padding-inline: 8px; }
  .asset-actions button[aria-disabled='true'] { opacity: 0.45; cursor: default; }
  .attach { color: var(--accent); }
  .warning { color: #a24613; overflow-wrap: anywhere; }
</style>
