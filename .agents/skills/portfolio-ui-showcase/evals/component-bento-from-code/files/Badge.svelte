<script>
  // tone: "done" (accent) | "pending" (muted) | "warning" | "failed" (danger). label is required: never colour alone.
  let { tone, label } = $props();
</script>
<span class="badge badge--{tone}">{label}</span>
<style>
  .badge { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .badge--done { background: color-mix(in srgb, var(--color-accent) 12%, #fff); color: var(--color-accent); }
  .badge--pending { background: color-mix(in srgb, var(--color-ink) 7%, #fff); color: var(--color-muted); }
  .badge--warning { background: color-mix(in srgb, var(--color-warning) 12%, #fff); color: var(--color-warning); }
  .badge--failed { background: color-mix(in srgb, var(--color-danger) 10%, #fff); color: var(--color-danger); }
</style>
