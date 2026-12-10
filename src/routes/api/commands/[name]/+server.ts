import type { RequestHandler } from '@sveltejs/kit'
import { catalog } from '#lib/server/commands/gateway.ts'
export const GET: RequestHandler = (event) => catalog(event, event.params.name)
