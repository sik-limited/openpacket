<script lang="ts">
  import Handle from './Handle.svelte'
  import type { NodeProps } from '../types'

  let {
    data,
    sourcePosition = 'bottom',
    targetPosition = 'top'
  }: NodeProps & {
    sourcePosition?: NodeProps['sourcePosition']
    targetPosition?: NodeProps['targetPosition']
  } = $props()

  const label = $derived(data && typeof data === 'object' && 'label' in data ? String(data.label ?? '') : '')
</script>

<Handle type="target" position={targetPosition ?? 'top'} />
<span class="flow-node-label">{label || 'Node'}</span>
<Handle type="source" position={sourcePosition ?? 'bottom'} />

<style>
  .flow-node-label {
    display: block;
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
