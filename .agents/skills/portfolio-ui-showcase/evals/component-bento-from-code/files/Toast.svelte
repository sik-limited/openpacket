<script>
  // Bottom toast: one line of text and at most one action. Dark surface.
  import * as m from "./messages";
  let { text, action } = $props();
</script>
<div class="toast" role="status"><span>{text}</span>{#if action}<button>{action}</button>{/if}</div>
<style>
  .toast { display: flex; align-items: center; gap: 16px; min-height: 48px; padding: 0 8px 0 16px; border-radius: 12px; background: var(--color-ink); color: #fff; font-size: 14px; box-shadow: 0 8px 24px rgb(0 0 0 / 18%); }
  .toast button { height: 36px; padding: 0 12px; border-radius: 8px; color: #7fe0cf; font-weight: 600; }
</style>
