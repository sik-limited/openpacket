import type { EdgeMarker, EdgeMarkerType, FlowEdge, MarkerProps } from './types'

export const defaultMarkerSize = 12.5
export const defaultMarkerColor = '#b1b1b7'

export function getMarkerId(marker: EdgeMarkerType | undefined, flowId?: string | null): string {
  if (!marker) return ''
  if (typeof marker === 'string') return marker

  const prefix = flowId ? `${flowId}__` : ''
  return (
    prefix +
    Object.keys(marker)
      .sort()
      .map((key) => `${key}=${marker[key as keyof EdgeMarker]}`)
      .join('&')
  )
}

export function createMarkers(
  edges: FlowEdge[],
  options: {
    id?: string | null
    defaultColor?: string | null
    defaultMarkerStart?: EdgeMarkerType
    defaultMarkerEnd?: EdgeMarkerType
  } = {}
): MarkerProps[] {
  const { id, defaultColor = defaultMarkerColor, defaultMarkerStart, defaultMarkerEnd } = options
  const ids = new Set<string>()
  const markers: MarkerProps[] = []

  for (const edge of edges) {
    for (const marker of [edge.markerStart ?? defaultMarkerStart, edge.markerEnd ?? defaultMarkerEnd]) {
      if (!marker || typeof marker !== 'object') continue
      const markerId = getMarkerId(marker, id)
      if (ids.has(markerId)) continue
      markers.push({ id: markerId, color: marker.color ?? defaultColor, ...marker })
      ids.add(markerId)
    }
  }

  return markers.sort((a, b) => a.id.localeCompare(b.id))
}

export function markerSize(marker: Pick<EdgeMarker, 'width' | 'height'>) {
  return {
    width: marker.width ?? defaultMarkerSize,
    height: marker.height ?? defaultMarkerSize
  }
}

export function markerPoints(type: EdgeMarker['type']): string {
  return type === 'arrow' ? '-5,-4 0,0 -5,4' : '-5,-4 0,0 -5,4 -5,-4'
}

export function markerFill(type: EdgeMarker['type'], color?: string | null) {
  return type === 'arrow' ? 'none' : (color ?? defaultMarkerColor)
}
