import { m } from '#lib/paraglide/messages.js'
import { type RequestHandler } from '@sveltejs/kit'
import { db } from '#lib/server/db.ts'
import { getAsset } from '#lib/server/domains/library/assets.ts'
export const GET: RequestHandler = ({ params, url }) => {
  try {
    const sql = db()
    const { bytes, mime } = getAsset(sql, url.searchParams.get('projectId') ?? '', params.hash ?? '')
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': mime,
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store'
      }
    })
  } catch {
    return new Response(m.app_asset_not_found(), { status: 404 })
  }
}
