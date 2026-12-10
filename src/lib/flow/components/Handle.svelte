<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { onDestroy } from 'svelte'
  import { canConnect, findClosestHandle, toConnection, type HandleRef } from '../connection'
  import { getHandlePosition } from '../geometry'
  import { handleBoundsFromElement } from '../dom'
  import { useFlow, useNodeId } from '../hooks.svelte'
  import type { HandleBounds, HandleType, Position } from '../types'

  let {
    id = null,
    type = 'source',
    position = 'top',
    isConnectable,
    isConnectableStart = true,
    isConnectableEnd = true,
    class: className = ''
  }: {
    id?: string | null
    type?: HandleType
    position?: Position
    isConnectable?: boolean
    isConnectableStart?: boolean
    isConnectableEnd?: boolean
    class?: string
  } = $props()

  const store = useFlow()
  const nodeId = useNodeId() ?? ''
  const connectable = $derived(
    isConnectable ?? store.getInternalNode(nodeId)?.connectable ?? store.options.nodesConnectable ?? true
  )

  let element: HTMLDivElement
  let cleanup = () => {}
  onDestroy(() => cleanup())
  let startPoint = { x: 0, y: 0 }

  const connection = $derived(store.connection)
  const connectingFrom = $derived(
    connection.inProgress &&
      connection.fromNode?.id === nodeId &&
      connection.fromHandle?.type === type &&
      (connection.fromHandle?.id ?? null) === id
  )
  const connectingTo = $derived(
    connection.inProgress &&
      connection.toNode?.id === nodeId &&
      connection.toHandle?.type === type &&
      (connection.toHandle?.id ?? null) === id
  )
  const valid = $derived(connectingTo && connection.isValid === true)

  function toFlow(clientX: number, clientY: number) {
    const container = element.closest<HTMLElement>('[data-flow-root]')
    if (!container) return { x: 0, y: 0 }
    const rect = container.getBoundingClientRect()
    const { x, y, zoom } = store.viewport
    return {
      x: (clientX - rect.left - x) / zoom,
      y: (clientY - rect.top - y) / zoom
    }
  }

  function boundsFor(element: HTMLElement, handleId: string | null): HandleBounds | null {
    const node = element.closest<HTMLElement>('[data-flow-node]')
    if (!node) return null
    return handleBoundsFromElement(element, node, nodeId, store.viewport.zoom, type, position, handleId)
  }

  function nearest(clientX: number, clientY: number, from: HandleRef) {
    return findClosestHandle(
      toFlow(clientX, clientY),
      store.options.connectionRadius ?? 20,
      store.nodeLookup as Map<string, import('../types').InternalNode>,
      from
    )
  }

  function onpointerdown(event: PointerEvent) {
    if (
      store.connection.inProgress ||
      !connectable ||
      !isConnectableStart ||
      event.button !== 0 ||
      event.isPrimary === false
    )
      return
    event.preventDefault()
    event.stopPropagation()

    const source = store.getInternalNode(nodeId)
    if (!source) return

    const handle =
      source.internals.handleBounds?.[type]?.find((item) => (item.id ?? null) === id) ??
      boundsFor(event.currentTarget as HTMLElement, id)

    const from: HandleRef = { nodeId, handleId: id, type }
    store.startConnection({ node: source, handle, position })
    store.updateConnection({ to: toFlow(event.clientX, event.clientY) })
    startPoint = { x: event.clientX, y: event.clientY }
    const pointerId = event.pointerId
    const allowed = (hit: ReturnType<typeof nearest>) =>
      !!hit &&
      hit.handle.connectableEnd !== false &&
      (hit.node.connectable ?? store.options.nodesConnectable) !== false &&
      canConnect(
        from,
        { nodeId: hit.node.id, handleId: hit.handle.id, type: hit.handle.type },
        store.options.connectionMode
      )

    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      const hit = nearest(moveEvent.clientX, moveEvent.clientY, from)
      const validTarget = allowed(hit)
      const targetPoint = hit
        ? getHandlePosition(hit.node, hit.handle, hit.handle.position, true)
        : toFlow(moveEvent.clientX, moveEvent.clientY)

      store.updateConnection({
        to: targetPoint,
        toNode: hit?.node ?? null,
        toHandle: hit?.handle ?? null,
        toPosition: hit?.handle.position ?? null,
        isValid: validTarget ? true : hit ? false : null
      })
    }

    const cancel = (e: Event) => {
      if (e instanceof PointerEvent && e.pointerId !== pointerId) return
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      cleanup()
    }
    cleanup = () => {
      cleanup = () => {}
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', cancel)
      window.removeEventListener('blur', cancel)
      store.endConnection()
    }
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return
      const hit = nearest(upEvent.clientX, upEvent.clientY, from)
      const active =
        store.connection.inProgress && store.getInternalNode(nodeId) && connectable && isConnectableStart
      cleanup()
      if (active && hit && allowed(hit)) {
        store.addEdge(
          toConnection(from, { nodeId: hit.node.id, handleId: hit.handle.id, type: hit.handle.type })
        )
      }
      if (Math.hypot(upEvent.clientX - startPoint.x, upEvent.clientY - startPoint.y) > 2) {
        const suppress = (click: MouseEvent) => {
          click.preventDefault()
          click.stopPropagation()
          window.removeEventListener('click', suppress, true)
        }
        window.addEventListener('click', suppress, true)
        setTimeout(() => window.removeEventListener('click', suppress, true), 0)
      }
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', cancel)
    window.addEventListener('blur', cancel)
  }
</script>

<div
  bind:this={element}
  data-flow-handle
  data-connectable-end={String(connectable && isConnectableEnd)}
  data-nodeid={nodeId}
  data-handleid={id ?? undefined}
  data-handletype={type}
  data-handlepos={position}
  class={[
    'flow-handle',
    position,
    type,
    className,
    { connectingfrom: connectingFrom, connectingto: connectingTo, valid, connectable }
  ]}
  role="button"
  tabindex="-1"
  aria-label={type === 'source' ? m.flow_source_handle() : m.flow_target_handle()}
  {onpointerdown}
></div>

<style>
  .flow-handle {
    position: absolute;
    z-index: 2;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    border: 1.5px solid #fff;
    background: #6657fe;
    box-shadow: 0 0 0 1px #6657fe;
    transform: translate(-50%, -50%);
    cursor: crosshair;
    touch-action: none;
    transition:
      width 100ms ease,
      height 100ms ease,
      background-color 100ms ease;
  }
  .flow-handle:hover,
  .flow-handle.connectable:hover {
    width: 10px;
    height: 10px;
  }
  .flow-handle.connectingfrom,
  .flow-handle.connectingto.valid {
    background: #4435f4;
    box-shadow: 0 0 0 4px #4435f422;
  }
  .flow-handle.connectingto:not(.valid) {
    background: #fff;
    border-color: #ef4444;
  }
  .flow-handle.left {
    left: 0;
    top: 50%;
  }
  .flow-handle.right {
    left: 100%;
    top: 50%;
  }
  .flow-handle.top {
    left: 50%;
    top: 0;
  }
  .flow-handle.bottom {
    left: 50%;
    top: 100%;
  }
</style>
