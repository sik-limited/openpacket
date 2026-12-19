import { getContext, setContext } from 'svelte'
import type { FlowStore } from './flow.svelte'
import type { FlowEdge, FlowNode, NodeConnection } from './types'

const FLOW_KEY = Symbol('flow')
const NODE_ID_KEY = Symbol('flow-node-id')

export function setFlowContext<NodeType extends FlowNode, EdgeType extends FlowEdge>(
  store: FlowStore<NodeType, EdgeType>
) {
  setContext(FLOW_KEY, store)
  return store
}

export function getFlowStore<
  NodeType extends FlowNode = FlowNode,
  EdgeType extends FlowEdge = FlowEdge
>(): FlowStore<NodeType, EdgeType> {
  const store = getContext<FlowStore<NodeType, EdgeType> | undefined>(FLOW_KEY)
  if (!store) throw new Error('Flow hooks must be used inside a <Flow> component')
  return store
}

export function useFlow<NodeType extends FlowNode = FlowNode, EdgeType extends FlowEdge = FlowEdge>() {
  return getFlowStore<NodeType, EdgeType>()
}

export function setNodeIdContext(id: string) {
  setContext(NODE_ID_KEY, id)
  return id
}

export function useNodeId() {
  return getContext<string | undefined>(NODE_ID_KEY)
}

export function useNodes<NodeType extends FlowNode = FlowNode>() {
  const store = getFlowStore<NodeType>()
  return {
    get current() {
      return store.nodes
    }
  }
}

export function useEdges<EdgeType extends FlowEdge = FlowEdge>() {
  const store = getFlowStore<FlowNode, EdgeType>()
  return {
    get current() {
      return store.edges
    }
  }
}

export function useNode<NodeType extends FlowNode = FlowNode>(id: string | (() => string)) {
  const store = getFlowStore<NodeType>()
  return {
    get current() {
      const nodeId = typeof id === 'function' ? id() : id
      return store.getNode(nodeId)
    }
  }
}

export function useInternalNode<NodeType extends FlowNode = FlowNode>(id: string | (() => string)) {
  const store = getFlowStore<NodeType>()
  return {
    get current() {
      const nodeId = typeof id === 'function' ? id() : id
      return store.getInternalNode(nodeId)
    }
  }
}

export function useViewport() {
  const store = getFlowStore()
  return {
    get current() {
      return store.viewport
    }
  }
}

export function useSelection<NodeType extends FlowNode = FlowNode, EdgeType extends FlowEdge = FlowEdge>() {
  const store = getFlowStore<NodeType, EdgeType>()
  return {
    get nodes() {
      return store.selectedNodes
    },
    get edges() {
      return store.selectedEdges
    },
    get nodeIds() {
      return store.selectedNodeIds
    },
    get edgeIds() {
      return store.selectedEdgeIds
    }
  }
}

export function useNodesInitialized() {
  const store = getFlowStore()
  return {
    get current() {
      return store.nodesInitialized
    }
  }
}

export function useConnection() {
  const store = getFlowStore()
  return {
    get current() {
      return store.connection
    }
  }
}

export function useNodeConnections({
  id,
  type,
  handleId
}: {
  id?: string | (() => string | undefined)
  type?: 'source' | 'target'
  handleId?: string | null
} = {}) {
  const store = getFlowStore()
  const nodeIdContext = useNodeId()

  return {
    get current(): NodeConnection[] {
      const nodeId = typeof id === 'function' ? id() : (id ?? nodeIdContext)
      if (!nodeId) return []
      const result: NodeConnection[] = []

      for (const edge of store.edges) {
        if (type !== 'target' && edge.source === nodeId) {
          if (handleId === undefined || edge.sourceHandle === handleId) {
            result.push({
              edgeId: edge.id,
              source: edge.source,
              target: edge.target,
              sourceHandle: edge.sourceHandle ?? null,
              targetHandle: edge.targetHandle ?? null
            })
          }
        }
        if (type !== 'source' && edge.target === nodeId) {
          if (handleId === undefined || edge.targetHandle === handleId) {
            result.push({
              edgeId: edge.id,
              source: edge.source,
              target: edge.target,
              sourceHandle: edge.sourceHandle ?? null,
              targetHandle: edge.targetHandle ?? null
            })
          }
        }
      }

      return result
    }
  }
}

export function useNodesData<NodeType extends FlowNode = FlowNode>(
  ids: string | string[] | (() => string | string[])
) {
  const store = getFlowStore<NodeType>()
  return {
    get current() {
      const list = typeof ids === 'function' ? ids() : ids
      const wanted = new Set(Array.isArray(list) ? list : [list])
      return store.nodes.filter((node) => wanted.has(node.id))
    }
  }
}

export function useUpdateNodeInternals() {
  const store = getFlowStore()
  return (
    id: string,
    dimensions: { width: number; height: number },
    handleBounds?: Parameters<typeof store.measureNode>[2]
  ) => {
    store.measureNode(id, dimensions, handleBounds)
  }
}
