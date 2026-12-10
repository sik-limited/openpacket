<script>
  import { createFlowStore, Flow } from '../../../src/lib/flow/index.ts'
  function create(id) {
    const events = []
    const store = createFlowStore({
      id,
      nodes: [
        { id: 'a', data: { label: 'A' }, position: { x: 60, y: 50 }, sourcePosition: 'right' },
        { id: 'b', data: { label: 'B' }, position: { x: 320, y: 50 }, targetPosition: 'left' }
      ],
      options: {
        minZoom: 0.75,
        maxZoom: 1.5,
        onNodesChange: (changes) => events.push(['nodes', changes]),
        onEdgesChange: (changes) => events.push(['edges', changes])
      }
    })
    const calls = { measureNode: 0, setOptions: 0 }
    for (const key of Object.keys(calls)) {
      const original = store[key].bind(store)
      store[key] = (...args) => {
        if (++calls[key] > Math.max(50, store.nodes.length * 4)) throw Error('Flow recursive updates: ' + key)
        return original(...args)
      }
    }
    return { store, calls, events }
  }
  const boards = [create('one'), create('two')]
  window.boards = boards
</script>

<button type="button" id="outside">Outside</button>

{#each boards as board}
  <section style="height:225px;width:580px">
    <Flow store={board.store}>
      <div contenteditable="true" role="textbox" tabindex="0" class="editor">Edit</div>
    </Flow>
  </section>
{/each}
