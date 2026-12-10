import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyNodeChanges, selectionChange } from './changes.ts'
import { addEdge, getElevatedEdgeZIndex, layoutEdges } from './edges.ts'
import {
  borderPoint,
  getEdgeCenter,
  getNodesInside,
  getViewportForBounds,
  pointToRendererPoint,
  rendererPointToPoint
} from './geometry.ts'
import { getGroupFrame, getMemberBounds } from './grouping.ts'
import { buildInternalNodes, calculateZ } from './internal.ts'
import { createMarkers, getMarkerId } from './markers.ts'
import {
  getBezierPath,
  getEdgePath,
  getSimpleBezierPath,
  getSmoothStepPath,
  getStepPath,
  getStraightPath
} from './paths.ts'
import { findClosestHandle } from './connection.ts'
import { resizeRect } from './resize.ts'
import { getDragItems, updateDragItems } from './selection.ts'
import type { FlowEdge, FlowNode, InternalNode } from './types.ts'

test('bezier path starts and ends at the handles', () => {
  const [path, labelX, labelY] = getBezierPath({
    sourceX: 0,
    sourceY: 0,
    sourcePosition: 'right',
    targetX: 100,
    targetY: 100,
    targetPosition: 'left'
  })
  assert.match(path, /^M0,0 C/)
  assert.match(path, /100,100$/)
  assert.ok(labelX > 0 && labelX < 100)
  assert.ok(labelY > 0 && labelY < 100)
})

test('bezier control point extends outward from the handle', () => {
  const [path] = getBezierPath({
    sourceX: 10,
    sourceY: 10,
    sourcePosition: 'right',
    targetX: 110,
    targetY: 10,
    targetPosition: 'left'
  })
  // source control = x + 0.5 * distance = 60, y stays 10
  assert.match(path, /C60,10 /)
})

test('simple bezier uses an axis midpoint control', () => {
  const [path, labelX] = getSimpleBezierPath({
    sourceX: 0,
    sourceY: 0,
    sourcePosition: 'right',
    targetX: 100,
    targetY: 80,
    targetPosition: 'left'
  })
  assert.match(path, /C50,0 /)
  assert.ok(labelX > 0 && labelX < 100)
})

test('smoothstep produces a rounded path and a label on the route', () => {
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX: 0,
    sourceY: 0,
    sourcePosition: 'right',
    targetX: 100,
    targetY: 100,
    targetPosition: 'left'
  })
  assert.match(path, /^M0 0/)
  assert.match(path, /Q/)
  assert.ok(Number.isFinite(labelX) && Number.isFinite(labelY))
})

test('step is smoothstep with square corners', () => {
  const [step] = getStepPath({
    sourceX: 0,
    sourceY: 0,
    sourcePosition: 'bottom',
    targetX: 100,
    targetY: 100,
    targetPosition: 'top'
  })
  assert.ok(!step.includes('Q0 0'))
  assert.ok(step.length > 0)
})

test('straight path and edge center are arithmetic midpoints', () => {
  const [path, labelX, labelY, offsetX, offsetY] = getStraightPath({
    sourceX: 0,
    sourceY: 0,
    targetX: 100,
    targetY: 50
  })
  assert.equal(path, 'M 0,0L 100,50')
  assert.deepEqual([labelX, labelY, offsetX, offsetY], [50, 25, 50, 25])
  assert.deepEqual(getEdgeCenter({ sourceX: 0, sourceY: 0, targetX: 100, targetY: 50 }), [50, 25, 50, 25])
})

test('edge path dispatcher covers all built-in types', () => {
  const params = {
    sourceX: 0,
    sourceY: 0,
    sourcePosition: 'right' as const,
    targetX: 100,
    targetY: 100,
    targetPosition: 'left' as const
  }
  for (const type of ['default', 'bezier', 'simplebezier', 'straight', 'step', 'smoothstep']) {
    const [path] = getEdgePath(type, params)
    assert.ok(path.startsWith('M'), `${type} produced an empty path`)
  }
})

test('viewport fit centres the bounds inside padding', () => {
  const viewport = getViewportForBounds({ x: 0, y: 0, width: 100, height: 100 }, 1000, 500, 0, 10, 0)
  assert.equal(viewport.zoom, 5)
  assert.equal(viewport.x, 250)
  assert.equal(viewport.y, 0)
})

test('screen and flow coordinates round-trip', () => {
  const transform: [number, number, number] = [120, -40, 1.5]
  const flow = { x: 33, y: 77 }
  assert.deepEqual(pointToRendererPoint(rendererPointToPoint(flow, transform), transform), flow)
})

test('culling respects partial, full and dragging', () => {
  const node = {
    id: 'a',
    position: { x: 0, y: 0 },
    measured: { width: 100, height: 100 },
    internals: {
      positionAbsolute: { x: 0, y: 0 },
      z: 0,
      userNode: {} as never,
      isParent: false,
      handleBounds: { source: [], target: [] }
    }
  } as InternalNode

  assert.equal(getNodesInside([node], { x: 0, y: 0, width: 50, height: 50 }, [0, 0, 1], true).length, 1)
  assert.equal(getNodesInside([node], { x: 0, y: 0, width: 50, height: 50 }, [0, 0, 1], false).length, 0)

  const outside = { ...node, dragging: true }
  assert.equal(
    getNodesInside([outside], { x: 500, y: 500, width: 50, height: 50 }, [0, 0, 1], true).length,
    1
  )
})

test('z-index elevates selections and keeps children above parents', () => {
  assert.equal(calculateZ({ selected: false }, 1000), 0)
  assert.equal(calculateZ({ selected: true }, 1000), 1000)
  assert.equal(calculateZ({ selected: true }, 1000, 'manual'), 0)

  const { nodeLookup } = buildInternalNodes([
    { id: 'parent', position: { x: 0, y: 0 }, width: 500, height: 500, zIndex: 5 },
    { id: 'child', parentId: 'parent', position: { x: 10, y: 10 }, width: 100, height: 100 }
  ])
  assert.equal(nodeLookup.get('child')?.internals.z, 6)
})

test('auto z-index gives root parents increasing bands', () => {
  const { nodeLookup } = buildInternalNodes(
    [
      { id: 'a', position: { x: 0, y: 0 }, width: 200, height: 200 },
      { id: 'a1', parentId: 'a', position: { x: 0, y: 0 }, width: 50, height: 50 },
      { id: 'b', position: { x: 400, y: 0 }, width: 200, height: 200 },
      { id: 'b1', parentId: 'b', position: { x: 0, y: 0 }, width: 50, height: 50 }
    ],
    { zIndexMode: 'auto' }
  )
  assert.ok((nodeLookup.get('b')?.internals.z ?? 0) > (nodeLookup.get('a')?.internals.z ?? 0))
})

test('subflow positions are relative by default and absolute on demand', () => {
  const nodes = [
    { id: 'parent', position: { x: 100, y: 50 }, width: 400, height: 400 },
    { id: 'child', parentId: 'parent', position: { x: 20, y: 30 }, width: 50, height: 50 }
  ]
  const relative = buildInternalNodes(nodes)
  assert.deepEqual(relative.nodeLookup.get('child')?.internals.positionAbsolute, { x: 120, y: 80 })

  const absolute = buildInternalNodes(nodes, { positionMode: 'absolute' })
  assert.deepEqual(absolute.nodeLookup.get('child')?.internals.positionAbsolute, { x: 20, y: 30 })
})

test('changes apply removal with precedence and set dimensions', () => {
  const nodes: FlowNode[] = [
    { id: 'a', position: { x: 0, y: 0 } },
    { id: 'b', position: { x: 10, y: 10 } }
  ]
  const next = applyNodeChanges(nodes, [
    { type: 'select', id: 'a', selected: true },
    { type: 'dimensions', id: 'a', dimensions: { width: 100, height: 50 }, setAttributes: true },
    { type: 'remove', id: 'b' }
  ])
  assert.equal(next.length, 1)
  assert.equal(next[0].selected, true)
  assert.deepEqual(next[0].measured, { width: 100, height: 50 })
  assert.equal(next[0].width, 100)

  const toggled = applyNodeChanges(next, [selectionChange('a', false)])
  assert.equal(toggled[0].selected, false)
})

test('group frame wraps members with padding and caption', () => {
  const members = [
    { x: 0, y: 0, width: 100, height: 50 },
    { x: 200, y: 100, width: 100, height: 50 }
  ]
  const frame = getGroupFrame(members, ['a', 'b'], { padding: 10, captionHeight: 20 })
  assert.deepEqual(
    { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
    { x: -10, y: -30, width: 320, height: 190 }
  )
  assert.deepEqual(getMemberBounds(members), { x: 0, y: 0, width: 300, height: 150 })
})

test('markers are deduplicated and stable', () => {
  const edges: FlowEdge[] = [
    { id: '1', source: 'a', target: 'b', markerEnd: { type: 'arrowclosed', color: '#f00' } },
    { id: '2', source: 'b', target: 'c', markerEnd: { type: 'arrowclosed', color: '#f00' } }
  ]
  const markers = createMarkers(edges, { id: 'flow' })
  assert.equal(markers.length, 1)
  assert.equal(markers[0].id, getMarkerId({ type: 'arrowclosed', color: '#f00' }, 'flow'))
})

test('floating edges attach to the rectangle border', () => {
  const point = borderPoint(
    { x: 0, y: 0, width: 100, height: 100 },
    { x: 300, y: 0, width: 100, height: 100 }
  )
  assert.deepEqual(point, { x: 100, y: 50 })
})

test('edge layout computes endpoints and elevated z-index', () => {
  const { nodeLookup } = buildInternalNodes([
    {
      id: 'a',
      position: { x: 0, y: 0 },
      measured: { width: 100, height: 100 },
      handles: [{ type: 'source', position: 'right', x: 99, y: 49 }]
    },
    {
      id: 'b',
      position: { x: 300, y: 0 },
      measured: { width: 100, height: 100 },
      handles: [{ type: 'target', position: 'left', x: 0, y: 49 }]
    }
  ])
  const layout = layoutEdges({
    edges: [{ id: 'e', source: 'a', target: 'b', selected: true }],
    nodeLookup
  })
  const edge = layout.get('e')
  assert.ok(edge)
  assert.equal(edge.sourceX, 100)
  assert.equal(edge.targetX, 300)
  assert.equal(edge.zIndex, 1000)
  assert.equal(
    getElevatedEdgeZIndex({
      sourceNode: nodeLookup.get('a')!,
      targetNode: nodeLookup.get('b')!,
      selected: true,
      elevateOnSelect: true
    }),
    1000
  )
})

test('addEdge deduplicates the same connection', () => {
  const edges = addEdge({ source: 'a', target: 'b', sourceHandle: null, targetHandle: null }, [])
  assert.equal(edges.length, 1)
  const duplicate = addEdge({ source: 'a', target: 'b', sourceHandle: null, targetHandle: null }, edges)
  assert.equal(duplicate.length, 1)
})

test('multi-drag keeps one shared delta and clamps the group', () => {
  const nodeA = {
    id: 'a',
    position: { x: 0, y: 0 },
    measured: { width: 50, height: 50 },
    internals: { positionAbsolute: { x: 0, y: 0 }, z: 0, userNode: {} as never, isParent: false }
  } as InternalNode
  const nodeB = {
    id: 'b',
    position: { x: 100, y: 0 },
    measured: { width: 50, height: 50 },
    internals: { positionAbsolute: { x: 100, y: 0 }, z: 0, userNode: {} as never, isParent: false }
  } as InternalNode

  const lookup = new Map([
    ['a', nodeA],
    ['b', nodeB]
  ])
  const items = getDragItems({
    nodeLookup: lookup,
    nodeId: 'a',
    selectedIds: new Set(['a', 'b']),
    pointer: { x: 10, y: 10 }
  })
  assert.equal(items.size, 2)

  const changes = updateDragItems(items, { x: 20, y: 20 })
  assert.deepEqual(
    changes.map((change) => change.position),
    [
      { x: 10, y: 10 },
      { x: 110, y: 10 }
    ]
  )
})

test('closest handle search prefers a handle inside the radius', () => {
  const { nodeLookup } = buildInternalNodes([
    {
      id: 'a',
      position: { x: 0, y: 0 },
      measured: { width: 100, height: 100 },
      handles: [{ id: 'out', type: 'source', position: 'right', x: 99, y: 49 }]
    },
    {
      id: 'b',
      position: { x: 120, y: 0 },
      measured: { width: 100, height: 100 },
      handles: [{ id: 'in', type: 'target', position: 'left', x: 0, y: 49 }]
    }
  ])
  const hit = findClosestHandle({ x: 120, y: 50 }, 20, nodeLookup, {
    nodeId: 'a',
    handleId: 'out',
    type: 'source'
  })
  assert.equal(hit?.node.id, 'b')
  assert.equal(hit?.handle.id, 'in')
})

test('resize handles adjust the rect from the opposite edge', () => {
  const start = { x: 0, y: 0, width: 100, height: 100 }

  assert.deepEqual(resizeRect(start, { x: 0, y: 0 }, { x: 20, y: 10 }, 'se'), {
    x: 0,
    y: 0,
    width: 120,
    height: 110
  })
  assert.deepEqual(resizeRect(start, { x: 0, y: 0 }, { x: 20, y: 10 }, 'nw'), {
    x: 20,
    y: 10,
    width: 80,
    height: 90
  })
  assert.deepEqual(resizeRect(start, { x: 0, y: 0 }, { x: 50, y: 0 }, 'se', { keepAspectRatio: true }), {
    x: 0,
    y: 0,
    width: 150,
    height: 150
  })
  assert.deepEqual(
    resizeRect(start, { x: 0, y: 0 }, { x: 500, y: 0 }, 'se', {
      maxWidth: 120,
      extent: [
        [0, 0],
        [200, 200]
      ]
    }),
    { x: 0, y: 0, width: 120, height: 100 }
  )
})
