import type { RequestHandler } from '@sveltejs/kit'
import { handleCommand } from '#lib/server/commands/gateway.ts'
export const POST: RequestHandler = (event) => handleCommand(event)
