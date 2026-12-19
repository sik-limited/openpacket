import { applyDrop, selectorOf, type DropTarget } from './canvas'

// A presentation contains resolved templates and decoded media. Patch the corresponding
// source nodes instead of replacing the page with a serialization of the preview.
export type CanvasOperation =
  | { op: 'set_style'; selector: string; style: Record<string, string | null> }
  | { op: 'set_html'; selector: string; html: string }
  | { op: 'duplicate' | 'remove'; selector: string }
  | { op: 'move'; selector: string; target: string; position: 'before' | 'after' | 'append' }

export type CanvasSession = {
  commit: (...operations: CanvasOperation[]) => boolean
  save: () => void
  step: (direction: 'undo' | 'redo') => void
  exit: () => void
  previous?: () => void
  next?: () => void
  operations?: CanvasOperation[]
  savedVersion?: number
  saving: boolean
}

export function moveOperation(element: Element, { ref, where }: DropTarget): CanvasOperation | undefined {
  if (element.contains(ref)) return
  if (where === 'before' && element.nextElementSibling === ref) return
  if (where === 'after' && element.previousElementSibling === ref) return
  if (where === 'inside' && element === ref.lastElementChild) return
  const { body } = element.ownerDocument
  return {
    op: 'move',
    selector: selectorOf(element, body),
    target: selectorOf(ref, body),
    position: where === 'inside' ? 'append' : where
  }
}

// The live editor and replay of unsaved drafts must perform identical DOM mutations.
// Rich text is already applied by the browser while typing.
export function applyCanvasOperation(doc: Document, operation: CanvasOperation) {
  const node = doc.body.querySelector(operation.selector)
  if (!node) return
  switch (operation.op) {
    case 'set_style': {
      const style = (node as HTMLElement | SVGElement).style
      for (const [property, value] of Object.entries(operation.style)) {
        if (value === null) style.removeProperty(property)
        else
          style.setProperty(
            property,
            value.replace(/\s*!important$/, ''),
            value.endsWith('!important') ? 'important' : ''
          )
      }
      if (!node.getAttribute('style')) node.removeAttribute('style')
      break
    }
    case 'set_html':
      node.innerHTML = operation.html
      break
    case 'move': {
      const ref = doc.body.querySelector(operation.target)
      if (ref && !node.contains(ref))
        applyDrop(node, { ref, where: operation.position === 'append' ? 'inside' : operation.position })
      break
    }
    case 'remove':
      node.remove()
      break
    case 'duplicate': {
      const clone = node.cloneNode(true) as Element
      clone.removeAttribute('id')
      clone.querySelectorAll('[id]').forEach((child) => child.removeAttribute('id'))
      node.after(clone)
      return clone
    }
  }
}
