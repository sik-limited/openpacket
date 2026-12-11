<script lang="ts">
  import { Check, ChevronDown, Pencil, Plus } from '@lucide/svelte'
  import { tick, untrack } from 'svelte'
  import Dialog from '#lib/Dialog.svelte'
  import { api, getWorkspaceCatalog, switchWorkspace, withWorkspaceSession } from '#lib/client.ts'
  import { m } from '#lib/paraglide/messages.js'
  import type { Workspace } from '#lib/workspace-url.ts'

  let { current, options }: { current: Workspace; options: Workspace[] | null } = $props()
  const menuId = $props.id()
  let menu: HTMLElement | undefined = $state()
  let trigger: HTMLButtonElement | undefined = $state()
  let input: HTMLInputElement | undefined = $state()
  let mode = $state<'create' | 'rename'>()
  let workspaces = $state.raw<Workspace[] | null>(untrack(() => options))
  let name = $state('')
  let busy = $state(false)
  let switching = $state(false)
  let refreshing = $state(false)
  let error = $state('')
  let invalidName = $state(false)
  let switchError = $state('')
  let connectionId = $state<string>()
  const currentName = $derived(workspaces?.find((workspace) => workspace.id === current.id)?.name ?? current.name)
  const connectionName = $derived(workspaces?.find((workspace) => workspace.id === connectionId)?.name)

  async function refresh(event: ToggleEvent) {
    if (event.newState !== 'open' || busy || switching || refreshing) return
    refreshing = true
    switchError = ''
    try {
      const result = await withWorkspaceSession(getWorkspaceCatalog)
      if (result.currentId === current.id) {
        workspaces = result.workspaces
        connectionId = result.selectedId
      }
    } catch (cause) {
      switchError = cause instanceof Error ? cause.message : m.app_request_failed()
    } finally {
      refreshing = false
    }
  }

  function open(action: 'create' | 'rename') {
    menu?.hidePopover()
    name = action === 'rename' ? currentName : ''
    error = ''
    invalidName = false
    switchError = ''
    mode = action
  }

  function close() {
    mode = undefined
    void tick().then(() => trigger?.focus())
  }

  function reportNameError(message: string) {
    invalidName = true
    error = message
    input?.focus()
  }

  async function goToWorkspace(id: string) {
    if (switching || refreshing) return
    switching = true
    switchError = ''
    try {
      await withWorkspaceSession(() => switchWorkspace(id))
      connectionId = id
    } catch (cause) {
      switchError = cause instanceof Error ? cause.message : m.workspace_switch_failed()
    } finally {
      switching = false
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (!mode || busy) return
    const next = name.trim()
    if (!next) {
      reportNameError(m.workspace_name_required())
      return
    }
    busy = true
    error = ''
    invalidName = false
    try {
      if (mode === 'create') {
        const created = await withWorkspaceSession(() => api<Workspace>('create_workspace', { name: next }))
        workspaces = [...(workspaces ?? []), created]
        close()
        await goToWorkspace(created.id)
      } else {
        const updated = await withWorkspaceSession(() => api<Workspace>('rename_workspace', { name: next }))
        workspaces = workspaces?.map((workspace) => workspace.id === updated.id ? updated : workspace) ?? null
        close()
      }
    } catch (cause) {
      if (cause instanceof Error && 'status' in cause && cause.status === 409) {
        reportNameError(m.workspace_name_taken())
      } else error = cause instanceof Error ? cause.message : m.app_request_failed()
    } finally {
      busy = false
    }
  }
</script>

<div class="workspace-control">
  <span id={menuId + '-label'} class="context">{m.workspace_label()}</span>
  {#if workspaces}
    <button class="trigger" type="button" bind:this={trigger} popovertarget={menuId}
      aria-labelledby={menuId + '-label ' + menuId + '-name'}>
      <span id={menuId + '-name'} class="current-name" title={currentName}>{currentName}</span>
      <ChevronDown aria-hidden="true" size={15} />
    </button>
    <div id={menuId} bind:this={menu} popover="auto" class="workspace-menu" onbeforetoggle={refresh}>
      <ul class="workspace-list" aria-busy={refreshing}>
        {#each workspaces as option (option.id)}
          <li>
            <button type="button" class:active={option.id === current.id}
              aria-current={option.id === current.id ? 'true' : undefined}
              aria-disabled={switching || refreshing} onclick={() => goToWorkspace(option.id)}>
              <span>{option.name}</span>
              {#if option.id === current.id}<Check aria-hidden="true" size={16} />{/if}
            </button>
          </li>
        {/each}
      </ul>
      <p class="connection-status" role="status">{connectionName ? m.workspace_connection_default({ name: connectionName }) : ''}</p>
      <div class="workspace-actions">
        <button type="button" disabled={switching || refreshing} onclick={() => open('create')}><Plus aria-hidden="true" size={16} />{m.workspace_new()}</button>
        <button type="button" disabled={switching || refreshing} onclick={() => open('rename')}><Pencil aria-hidden="true" size={15} />{m.workspace_rename()}</button>
      </div>
    </div>
  {:else}
    <span class="current-name standalone">{currentName}</span>
  {/if}
</div>

{#if switchError}<p class="error" role="alert">{switchError}</p>{/if}
{#if mode}
  <Dialog title={mode === 'create' ? m.workspace_new() : m.workspace_rename()} close={() => { if (!busy) close() }}>
    <form class="stack" onsubmit={save}>
      <label>
        {m.workspace_name()}
        <input data-focus bind:this={input} bind:value={name} maxlength="80" required
          aria-invalid={invalidName} aria-describedby={error ? menuId + '-error' : undefined}
          oninput={() => { error = ''; invalidName = false }} />
      </label>
      {#if error}<p id={menuId + '-error'} class="error" role="alert">{error}</p>{/if}
      <div class="row end">
        <button type="button" disabled={busy} onclick={close}>{m.gallery_cancel()}</button>
        <button class="primary" type="submit" disabled={busy}>
          {busy ? m.workspace_saving() : mode === 'create' ? m.gallery_create() : m.gallery_confirm_rename()}
        </button>
      </div>
    </form>
  </Dialog>
{/if}

<style>
  .workspace-control {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-inline-size: 0;
    max-inline-size: 100%;
    anchor-name: --gallery-workspace;
  }
  .context { flex-shrink: 0; color: var(--muted); font-size: 13px; }
  .trigger {
    min-width: 0;
    min-height: 32px;
    padding-inline: 8px;
    background: var(--subtle);
  }
  .current-name { overflow: hidden; text-overflow: ellipsis; font-weight: 650; }
  .standalone { padding-inline: 4px; font-size: 14px; overflow-wrap: anywhere; }
  .workspace-menu {
    position: fixed;
    inset: auto;
    inset-block-start: var(--workspace-menu-top, 70px);
    inset-inline-end: max(18px, 5.5vw);
    margin: 0;
    padding: 6px;
    border: 0;
    border-radius: 13px;
    width: min(285px, calc(100vw - 36px));
    color: inherit;
    box-shadow: 0 4px 24px #1414271a, 0 0 0 1px #1414270a;
    overscroll-behavior: contain;
  }
  @media (max-width: 680px) {
    .workspace-menu { --workspace-menu-top: 60px; }
    form input { font-size: 16px; }
  }
  @media (max-width: 400px) {
    .workspace-control:has(.trigger) .context {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      clip-path: inset(50%);
      overflow: hidden;
      white-space: nowrap;
    }
  }
  @supports (top: anchor(bottom)) {
    .workspace-menu {
      position-anchor: --gallery-workspace;
      inset-block-start: calc(anchor(bottom) + 6px);
      inset-inline-end: anchor(end);
      position-try-fallbacks: flip-block;
    }
  }
  .workspace-list { margin: 0; padding: 0; list-style: none; max-height: 38dvh; overflow: auto; }
  .workspace-menu button {
    width: 100%;
    justify-content: flex-start;
    min-height: 36px;
    padding: 7px 10px;
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: start;
  }
  .workspace-menu button.active {
    justify-content: space-between;
    gap: 8px;
    font-size: 14px;
    font-weight: 650;
    color: var(--accent);
  }
  .connection-status {
    margin: 0;
    padding: 4px 10px;
    color: var(--muted);
    font-size: 13px;
    overflow-wrap: anywhere;
  }
  .connection-status:empty { padding: 0; }
  .workspace-actions { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--subtle); }
  .error { color: #a24613; overflow-wrap: anywhere; }
</style>
