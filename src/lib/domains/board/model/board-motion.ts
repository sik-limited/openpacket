import type { Card } from '../../../types'

type Flight = { start: number; from: Card; to: Card; current: Card }

// Retarget from the last painted point. The SSE echo of an optimistic move
// has the same destination and must never start the flight a second time.
export class BoardMotion {
  private flights = new Map<string, Flight>()
  private previous = new Map<string, Card>()

  update(cards: Map<string, Card>, animate: boolean, skip: (id: string) => boolean) {
    const now = performance.now()
    for (const [id, flight] of this.flights) {
      const next = cards.get(id)
      if (!next || skip(id)) this.flights.delete(id)
      else if (flight.to.x === next.x && flight.to.y === next.y) flight.to = next
    }
    for (const [id, to] of cards) {
      const last = this.previous.get(id)
      if (!last || (last.x === to.x && last.y === to.y)) continue
      const from = this.flights.get(id)?.current ?? last
      this.flights.delete(id)
      if (animate && !skip(id)) this.flights.set(id, { start: now, from, to, current: from })
    }
    this.previous = cards
  }
  release(card: Card) {
    this.flights.delete(card.id)
    this.previous = new Map(this.previous).set(card.id, card)
  }
  advance() {
    const now = performance.now()
    for (const [id, flight] of this.flights) {
      const t = Math.min(1, (now - flight.start) / 205)
      if (t === 1) {
        this.flights.delete(id)
        continue
      }
      const { from, to } = flight
      const remaining = (1 - t) ** 3
      flight.current = { ...to, x: to.x + (from.x - to.x) * remaining, y: to.y + (from.y - to.y) * remaining }
    }
    return this.flights.size > 0
  }
  at(card: Card) {
    return this.flights.get(card.id)?.current ?? card
  }
  stop() {
    this.flights.clear()
  }
}
