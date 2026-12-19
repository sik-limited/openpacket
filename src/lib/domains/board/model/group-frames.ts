import type { Card, Project } from '../../../types'
import type { GroupRegion } from '../../sequences/group-regions'
import { artboardSize } from '../../../page-format.ts'

export type GroupFrame = {
  groups: GroupRegion['groups']
  x: number
  y: number
  width: number
  height: number
  empty: boolean
  compact: boolean
  tiny: boolean
}

export function groupFrameHeaderHeight({ tiny, compact }: Pick<GroupFrame, 'tiny' | 'compact'>) {
  return tiny ? 15 : compact ? 22 : 34
}

// Match the canvas camera in CSS pixels. Borders and click targets keep a constant screen size.
export function groupFrames(
  regions: GroupRegion[],
  cardAt: (id: string) => Card,
  camera: { x: number; y: number; zoom: number; w: number; h: number; captionHeight: number },
  detached?: ReadonlySet<string>,
  project?: Partial<Pick<Project, 'type' | 'pageSize'>>,
  routeFrames?: Map<string, GroupFrame>
) {
  const { x, y, zoom, w, h } = camera
  const frames: GroupFrame[] = []
  const compact = zoom < 0.52
  const tiny = zoom < 0.2
  const pad = tiny ? 3 : compact ? 5 : 10
  for (const { groups, members, emptySlot } of regions) {
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    if (emptySlot) {
      const size = artboardSize(project)
      left = emptySlot.x
      top = emptySlot.y
      right = left + size.width
      bottom = top + size.height
    }
    for (const id of members) {
      if (members.length > 1 && detached?.has(id)) continue
      const card = cardAt(id)
      const size = artboardSize(project, card)
      left = Math.min(left, card.x)
      top = Math.min(top, card.y)
      right = Math.max(right, card.x + size.width)
      bottom = Math.max(bottom, card.y + size.height)
    }
    if (!Number.isFinite(left)) continue
    const x0 = Math.round(x + left * zoom) - pad
    const y0 = Math.round(y + top * zoom) - groupFrameHeaderHeight({ tiny, compact })
    const x1 = Math.round(x + right * zoom) + pad
    const y1 =
      Math.round(y + bottom * zoom + (emptySlot ? 0 : camera.captionHeight)) + (tiny ? 2 : compact ? 3 : pad)
    const frame = {
      groups,
      empty: !!emptySlot,
      x: x0,
      y: y0,
      width: x1 - x0,
      height: y1 - y0,
      compact,
      tiny
    }
    // Offscreen endpoints must stay fixed when panning past a long row.
    if (routeFrames) for (const { id } of groups) routeFrames.set(id, frame)
    if (x0 > w || y0 > h || x1 < 0 || y1 < 0) continue
    frames.push(frame)
  }
  return frames
}

// Keep the DOM overlay untouched when only a card inside its frame moved.
export function sameFrames(a: GroupFrame[], b: GroupFrame[]) {
  return (
    a.length === b.length &&
    a.every((f, i) => {
      const next = b[i]
      return (
        f.groups === next.groups &&
        f.x === next.x &&
        f.y === next.y &&
        f.width === next.width &&
        f.height === next.height &&
        f.compact === next.compact &&
        f.tiny === next.tiny &&
        f.empty === next.empty
      )
    })
  )
}
