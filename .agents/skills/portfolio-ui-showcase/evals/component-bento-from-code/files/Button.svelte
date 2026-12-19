<script>
  // variant: "primary" (ink fill, white text) | "secondary" (surface, 1px border ink 14%)
  let { variant = "secondary", children } = $props();
</script>
<button class="btn btn--{variant}">{@render children()}</button>
<style>
  .btn { height: 40px; padding: 0 16px; border-radius: var(--radius-control); font-size: var(--font-size-ui); font-weight: 600; }
  .btn--primary { background: var(--color-ink); color: #fff; }
  .btn--secondary { background: var(--color-surface); color: var(--color-ink); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-ink) 14%, transparent); }
</style>
