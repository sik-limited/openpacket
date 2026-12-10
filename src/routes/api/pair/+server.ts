import { json, type RequestHandler } from '@sveltejs/kit'
import { z } from 'zod'
import { pair, viewerCookie } from '#lib/server/commands/access.ts'
import { failure } from '#lib/server/commands/errors.ts'
export const POST: RequestHandler = async ({ request, cookies }) => {
  try {
    const { ticket, targetId } = z
      .strictObject({
        targetId: z.string().min(1).max(64).optional(),
        ticket: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional()
      })
      .parse(await request.json())
    const result = pair(request, ticket, targetId)
    if ('viewer' in result) {
      cookies.set(viewerCookie(), result.viewer, {
        path: '/',
        httpOnly: true,
        sameSite: 'strict',
        secure: new URL(request.url).protocol === 'https:',
        maxAge: 1800
      })
    }
    const data = 'viewer' in result ? { session: result.session, expires: result.expires } : result
    return json(data, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return failure(error)
  }
}
