<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import type { Card, OrderRules } from '../../../types'

  let {
    rules,
    pages,
    busy,
    change
  }: {
    rules: OrderRules
    pages: ReadonlyMap<string, Card>
    busy: boolean
    change: (rules: OrderRules) => void
  } = $props()

  const items = $derived([
    ...rules.required.map((id) => ({ id, kind: 'required' as const, label: m.editor_required() })),
    ...rules.excluded.map((id) => ({ id, kind: 'excluded' as const, label: m.editor_excluded() })),
    ...rules.fixed.map(({ pageId, position }) => ({
      id: pageId,
      kind: 'fixed' as const,
      label: m.editor_fixed({ position: position + 1 })
    }))
  ])

  function release(kind: keyof OrderRules, id: string) {
    if (kind === 'fixed') change({ ...rules, fixed: rules.fixed.filter((item) => item.pageId !== id) })
    else change({ ...rules, [kind]: rules[kind].filter((pageId) => pageId !== id) })
  }
</script>

{#if items.length}
  <details>
    <summary>{m.editor_rules({ count: items.length })}</summary>
    {#each items as item (item.kind + ':' + item.id)}
      {@const title = pages.get(item.id)?.title ?? item.id}
      <div class="row">
        <span class="single" {title}>{title}</span>
        <span>{item.label}</span>
        <button
          disabled={busy}
          aria-label={m.editor_remove_rule({ title, rule: item.label })}
          onclick={() => release(item.kind, item.id)}
        >
          {m.editor_release()}
        </button>
      </div>
    {/each}
  </details>
{/if}

<style>
  details {
    padding: 0 8px 4px 12px;
    font-size: 13px;
    color: #656570;
  }
  summary {
    cursor: pointer;
    padding: 6px 0;
  }
  .single {
    flex: 1;
    color: #24242a;
  }
  button {
    font-size: inherit;
    min-height: 32px;
    padding: 0 8px;
  }
</style>
