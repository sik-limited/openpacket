<script lang="ts">
  import type { NodeProps } from '../types'

  let { data, selected = false }: NodeProps = $props()
  const label = $derived(data && typeof data === 'object' && 'label' in data ? String(data.label ?? '') : '')
</script>

<div class="flow-group-node" class:selected>
  <span>{label || 'Group'}</span>
</div>

<style>
  .flow-group-node {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    padding: 10px 14px;
    color: #5b4b8a;
    font-size: 12px;
    font-weight: 650;
    border: 1px solid #c9c3fb;
    border-radius: 10px;
    background: #4435f40a;
    box-sizing: border-box;
  }
  .selected {
    border-color: #6657fe;
    box-shadow: 0 0 0 3px #4435f41a;
  }
</style>
