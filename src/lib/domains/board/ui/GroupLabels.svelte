<script lang="ts">
  import { contextTrigger, type MenuAnchor } from '../../../ui/context-trigger'
  import type { GroupFrame } from '../model/group-frames'
  let {
    frames,
    activeGroupId,
    filterGroups,
    ranks,
    picking = false,
    grab,
    context,
    switchGroup
  }: {
    frames: GroupFrame[]
    activeGroupId?: string
    filterGroups?: Set<string>
    ranks?: Map<string, number[]>
    picking?: boolean
    context: (anchor: MenuAnchor, id: string) => boolean | void
    grab: (event: PointerEvent, frame: GroupFrame, id: string) => void
    switchGroup: (id: string) => void
  } = $props()
</script>

{#each frames as frame (frame.groups[0].id)}
  <div
    class="labels"
    data-group-labels
    class:compact={frame.compact}
    class:tiny={frame.tiny}
    style:transform={`translate3d(${Math.max(0, frame.x)}px,${frame.y}px,0)`}
    style:max-width={Math.max(0, frame.width + Math.min(0, frame.x)) + 'px'}
  >
    {#each frame.groups as group (group.id)}
      <button
        aria-pressed={filterGroups ? filterGroups.has(group.id) : activeGroupId === group.id}
        class:faded={filterGroups && !filterGroups.has(group.id)}
        title={group.name}
        aria-haspopup={picking ? undefined : 'menu'}
        use:contextTrigger={(anchor) => context(anchor, group.id)}
        class:movable={!picking && !frame.empty}
        class:picking
        onpointerdown={(event) => {
          if (!picking && !frame.empty) grab(event, frame, group.id)
        }}
        onclick={(event) => {
          if (picking || frame.empty || event.detail === 0) switchGroup(group.id)
        }}
      >
        {#if ranks?.has(group.id)}
          <span class="rank" aria-hidden="true">{ranks.get(group.id)?.join('·')}</span>
        {/if}
        <span class="single">{group.name}</span>
      </button>
    {/each}
  </div>
{/each}

<style>
  .labels {
    position: absolute;
    left: 0;
    top: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    overflow-x: auto;
    scrollbar-width: none;
    pointer-events: none;
  }
  button {
    pointer-events: auto;
    flex: none;
    max-width: 100%;
    color: #525362;
    padding: 0 8px;
    font-size: 13px;
    font-weight: 620;
    min-height: 25px;
    min-width: 0;
    border-radius: 7px;
    gap: 4px;
  }
  .faded {
    opacity: 0.32;
  }
  .rank {
    flex: none;
    min-width: 1.35em;
    padding-inline: 0.25em;
    font-size: 0.92em;
    line-height: 1.35;
    text-align: center;
    border-radius: 1em;
    color: white;
    background: #08784c;
  }
  .picking.faded { opacity: 0.62; }
  .picking:hover, .picking:focus-visible { opacity: 1; }
  .movable {
    cursor: grab;
    user-select: none;
    touch-action: none;
    -webkit-touch-callout: none;
  }
  .movable:active {
    cursor: grabbing;
  }
  button[aria-pressed='true'] {
    font-weight: 700;
    color: var(--green);
  }
  .compact {
    padding: 0;
  }
  .compact button {
    font-size: 11.5px;
    min-height: 22px;
    padding-inline: 6px;
  }
  .tiny button {
    font-size: 10px;
    min-height: 15px;
    padding-inline: 4px;
  }
  button:not(:disabled):hover {
    background: #fff;
    color: var(--green);
  }
  button:focus-visible {
    outline-offset: -2px;
  }
</style>
