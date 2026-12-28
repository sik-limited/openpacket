<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    position = 'top-right',
    class: className = '',
    children
  }: {
    position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-center' | 'bottom-center'
    class?: string
    children?: Snippet
  } = $props()
</script>

<div class={['flow-panel', position, className]}>
  {@render children?.()}
</div>

<style>
  .flow-panel {
    position: absolute;
    z-index: 10;
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .top-left {
    top: 10px;
    left: 10px;
  }
  .top-center {
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
  }
  .top-right {
    top: 10px;
    right: 10px;
  }
  .bottom-left {
    bottom: 10px;
    left: 10px;
  }
  .bottom-center {
    bottom: 10px;
    left: 50%;
    transform: translateX(-50%);
  }
  .bottom-right {
    right: 10px;
    bottom: 10px;
  }
</style>
