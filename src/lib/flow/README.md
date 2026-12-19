# Flow

xyflow에서 검증된 동작만 골라 옮긴, 의존성 없는 Svelte 5 플로우 모듈이다. 노드·엣지·엣지 라벨·마커·서브플로우·그룹·선택·팬줌·미니맵·툴바·키보드 이동을 한 폴더에서 재사용한다. `d3-*`, `@xyflow/*`에 의존하지 않는다.

- 순수 계산: `geometry.ts`, `paths.ts`, `edges.ts`, `grouping.ts`, `changes.ts`, `selection.ts`, `viewport.ts`, `connection.ts`
- 반응형 상태: `flow.svelte.ts` (`FlowStore`)
- 화면: `components/*.svelte`
- 훅: `hooks.svelte.ts`
- 진입점: `index.ts`

## 빠른 시작

```svelte
<script lang="ts">
  import {
    Background,
    Controls,
    Flow,
    MiniMap,
    NodeToolbar,
    createFlowStore,
    type FlowEdge,
    type FlowNode
  } from '#lib/flow/index.ts'

  const nodes: FlowNode[] = [
    {
      id: 'a',
      position: { x: 0, y: 0 },
      data: { label: 'Alpha' },
      sourcePosition: 'right',
      targetPosition: 'left'
    },
    {
      id: 'b',
      position: { x: 320, y: 120 },
      data: { label: 'Beta' },
      sourcePosition: 'right',
      targetPosition: 'left'
    }
  ]

  const edges: FlowEdge[] = [
    { id: 'e1', source: 'a', target: 'b', label: 'flow', markerEnd: { type: 'arrowclosed' } }
  ]

  const store = createFlowStore({
    id: 'demo',
    nodes,
    edges,
    options: { positionMode: 'absolute', connectionRadius: 20 }
  })
</script>

<div style="height: 100vh">
  <Flow {store} fitView selectionOnDrag>
    <Background />
    <Controls />
    <MiniMap />
    <NodeToolbar nodeId="a">
      <button type="button">열기</button>
    </NodeToolbar>
  </Flow>
</div>
```

`Flow`는 `store`를 소유하지 않는다. `createFlowStore()`로 만든 인스턴스를 넘기고, 필요하면 `bind:this` 없이도 `store.nodes`, `store.viewport`를 직접 읽고 쓸 수 있다.

## 노드

- `NodeWrapper`가 위치(`translate`), z-index, 선택·드래그 상태, 측정, 키보드 이동, 포커스 자동 팬을 담당한다.
- 기본 타입은 `default`, `group`이고 `nodeTypes`로 교체한다.

```svelte
<script lang="ts">
  import type { NodeProps } from '#lib/flow/index.ts'
  import MetricNode from './MetricNode.svelte'

  const nodeTypes = { metric: MetricNode }
</script>

<Flow {store} {nodeTypes} />
```

```svelte
<!-- MetricNode.svelte -->
<script lang="ts">
  import { Handle, NodeResizer, type NodeProps } from '#lib/flow/index.ts'
  let { data, selected }: NodeProps = $props()
</script>

<Handle type="target" position="left" />
<strong>{data?.label}</strong>
{#if selected}<span>선택됨</span>{/if}
{#if selected}<NodeResizer minWidth={120} minHeight={60} keepAspectRatio />{/if}
<Handle type="source" position="right" />
```

측정값은 `store.measurements`에 저장되고 `buildInternalNodes()`가 `measured`와 `handleBounds`를 합성한다. 고정 크기 카드라면 `measured: { width, height }`를 직접 넣어 ResizeObserver를 건너뛸 수 있다.

## 엣지·엣지 타입·마커

내장 타입은 `default`(bezier), `bezier`, `simplebezier`, `straight`, `step`, `smoothstep`이다.

```ts
const edges: FlowEdge[] = [
  {
    id: 'e1',
    source: 'a',
    target: 'b',
    type: 'smoothstep',
    pathOptions: { borderRadius: 8, offset: 24, stepPosition: 0.5 },
    markerEnd: { type: 'arrowclosed', color: '#4435f4', width: 14, height: 14 },
    label: 'order',
    interactionWidth: 20
  }
]
```

- 경로 계산은 `getBezierPath`, `getSimpleBezierPath`, `getSmoothStepPath`, `getStepPath`, `getStraightPath`, `getEdgePath`로 직접 쓸 수 있다. 모두 `[path, labelX, labelY, offsetX, offsetY]`를 돌려준다.
- 마커는 `createMarkers()`가 중복 제거하고 `MarkerDefinition.svelte`가 `<defs>`를 그린다. 문자열 마커는 직접 정의해야 한다.
- 라벨은 `EdgeLabels.svelte`가 화면 좌표에 그려 확대해도 글자 크기가 일정하다. xyflow처럼 라벨도 확대하려면 뷰포트 안쪽 레이어로 옮기면 된다.
- 선택한 엣지 툴바는 `EdgeToolbar`가 `scale(1 / zoom)`으로 버튼 크기를 보정한다.
- 커스텀 엣지는 `BaseEdge`를 감싸면 클릭 영역(기본 20px)과 마커 처리를 그대로 얻는다.
- 커스텀 노드에 `NodeResizer`를 넣으면 4개 선과 4개 코너 핸들로 크기를 바꿀 수 있다. `keepAspectRatio`, `min/maxWidth`, `extent`를 지원하고, 순수 계산은 `resizeRect()`로 분리되어 있다.

```svelte
<script lang="ts">
  import { BaseEdge, getBezierPath, type EdgeProps } from '#lib/flow/index.ts'
  let { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, ...rest }: EdgeProps = $props()
  const [path] = $derived(
    getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
  )
</script>

<BaseEdge {path} markerStart={rest.markerStart} markerEnd={rest.markerEnd} />
```

## 서브플로우와 그룹

두 가지 좌표 모델을 지원한다.

- `positionMode: 'parent-relative'` (기본): xyflow와 같다. 자식 `position`은 부모 기준이고 `internals.positionAbsolute`는 절대 좌표다.
- `positionMode: 'absolute'`: 이 앱의 `Card.x/y`처럼 모든 노드가 절대 좌표다. `parentId`는 소속 표시로만 쓰고 위치 계산에는 부모를 더하지 않는다.

```ts
const nodes: FlowNode[] = [
  {
    id: 'group',
    type: 'group',
    position: { x: 0, y: 0 },
    width: 600,
    height: 400,
    zIndex: -1
  },
  { id: 'a', parentId: 'group', position: { x: 40, y: 60 }, data: { label: 'A' } }
]

const store = createFlowStore({ nodes, options: { positionMode: 'absolute', zIndexMode: 'auto' } })
```

- `extent: 'parent'`은 자식이 부모 사각형을 벗어나지 않게 한다. `expandParent: true`면 자식이 밖으로 나갈 때 부모를 키운다.
- `getGroupFrame(members, ids, { padding, captionHeight })`로 접힌 그룹이 아닌 **펼친 그룹 프레임**을 계산한다.
- `getGroupRect()`, `getGroupRects()`, `getSubtreeBounds()`, `getSubtreeIds()`, `getChangeParentPatch()`를 제공한다.
- `deleteElements()`는 기본으로 자손까지 지운다. 그룹 레코드만 지우려면 `cascade: false`.

## 선택·드래그·연결

- 빈 곳 드래그: 팬. `Shift`(또는 `selectionOnDrag`) 드래그: 마퀴 선택. `selectionMode`는 `partial`/`full`.
- 다중 선택 드래그는 하나의 delta를 공유하고, `nodeExtent`가 있으면 선택 전체의 합집합 박스로 한 번만 클램프한다.
- 포트 연결은 보이는 핸들 크기와 별개로 `connectionRadius`(기본 20 flow 단위) 안의 가장 가까운 핸들을 찾는다. 드래그 중 유효/무효 대상은 `valid`/`invalid` 클래스로 표시된다.
- 엣지 클릭은 투명한 `interactionWidth` 경로가 담당한다.
- 노드 드래그·마퀴·연결 모두 가장자리에서 자동 팬을 한다(`calcAutoPan`, 40px, speed 15).
- 드래그 후 click은 한 번 억제해 의도치 않은 선택 토글을 막는다.

## 훅

```ts
import {
  useConnection,
  useEdges,
  useFlow,
  useInternalNode,
  useNode,
  useNodeConnections,
  useNodes,
  useNodesData,
  useNodesInitialized,
  useSelection,
  useUpdateNodeInternals,
  useViewport
} from '#lib/flow/index.ts'
```

| 훅                                           | 반환                                      |
| -------------------------------------------- | ----------------------------------------- |
| `useFlow()`                                  | `FlowStore`                               |
| `useNodes()` / `useEdges()`                  | `{ current }`                             |
| `useNode(id)` / `useInternalNode(id)`        | `{ current }`                             |
| `useViewport()`                              | `{ current: Viewport }`                   |
| `useSelection()`                             | `{ nodes, edges, nodeIds, edgeIds }`      |
| `useNodesInitialized()`                      | `{ current: boolean }`                    |
| `useConnection()`                            | `{ current: ConnectionState }`            |
| `useNodeConnections({ id, type, handleId })` | `{ current: NodeConnection[] }`           |
| `useNodesData(ids)`                          | `{ current }`                             |
| `useUpdateNodeInternals()`                   | `(id, dimensions, handleBounds?) => void` |

훅은 `<Flow>` 안에서만 동작한다. 커스텀 노드 안에서는 `useNodeId()`로 현재 노드 id를 얻는다.

## 검증

```bash
npx svelte-check --tsconfig ./tsconfig.json
node --test --experimental-strip-types src/lib/flow/flow.test.ts
```

테스트는 경로·줌·컬링·z-index·서브플로우·변경 적용·그룹 프레임·마커·플로팅 엣지·다중 드래그·가장 가까운 핸들까지 다룬다.

## 이 앱에 붙일 때

`Board.svelte`는 Canvas라서 컴포넌트를 그대로 넣을 수 없다. 대신 두 가지 경로가 있다.

1. 기존 Canvas 위에 SVG 오버레이를 얹고 `store.edgeLayouts`의 좌표를 그대로 쓴다. 뷰포트 transform을 Canvas와 똑같이 맞추면 엣지·라벨·툴바만 DOM으로 올릴 수 있다.
2. 노드까지 DOM으로 옮길 때는 `store.visibleNodes`를 `NodeWrapper`로 렌더링하고, 기존 썸네일·포커스 미리보기를 커스텀 노드 컴포넌트로 감싼다.

Canvas 쪽에서 바로 재사용할 수 있는 순수 함수는 `getViewportForBounds`, `getNodesInside`, `isEdgeVisible`, `getEdgePosition`, `getBezierPath`, `getSmoothStepPath`, `getGroupFrame`, `calcAutoPan`이다.

## 주의할 점

- `nodes`, `edges`는 **불변 교체**해야 한다. 같은 객체를 mutate하면 내부 캐시와 `nodeLookup`이 갱신되지 않는다.
- `measured`는 노드 교체 시 함께 넘겨야 한다. 빠지면 다시 측정될 때까지 `visibility: hidden`이다.
- 엣지는 양 끝 노드의 `handleBounds`가 준비되어야 그려진다. 동적 핸들은 `useUpdateNodeInternals()`로 재측정한다.
- 선택된 노드는 z-index `+1000`, 자식은 부모보다 최소 `+1`이다. `zIndexMode: 'manual'`은 선택 승격만 끄고 부모-자식 규칙은 유지한다.
- `auto` z-index는 루트 부모가 첫 자식을 얻은 순서에 의존한다.
- 마퀴 시작점은 flow 좌표로 보관한다. 화면 좌표만 쓰면 자동 팬 중 선택 영역이 미끄러진다.
- `prefers-reduced-motion`에서는 `animated` 엣지의 dash 애니메이션을 끄는 것을 권장한다.
- SSR에서는 `store.width`가 0이라 `fitView`가 미뤄진다. `nodesInitialized` 이후에 호출된다.
