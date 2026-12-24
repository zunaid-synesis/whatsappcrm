import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { LOGO_MAX_BYTES } from '@/lib/branding/branding'
import { sniffLogoType, logoObjectPath, logoPathFromUrl } from '@/lib/branding/logo'

// Logo upload for Settings → Branding (admin-only). The file type is read
// from the bytes, not the browser's claim, and stored in the public
// `branding` bucket under a random name (logos/<uuid>.<ext>).

const BUCKET = 'branding'

async function removeOldLogo(oldUrl: string | null | undefined) {
  const path = logoPathFromUrl(oldUrl)
  if (path) await supabaseAdmin().storage.from(BUCKET).remove([path])
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`branding-logo:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const form = await request.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Choose an image to upload' }, { status: 400 })
    }
    if (file.size > LOGO_MAX_BYTES) {
      return NextResponse.json({ error: 'The logo must be 1 MB or smaller' }, { status: 400 })
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = sniffLogoType(bytes)
    if (!type) {
      return NextResponse.json({ error: 'The logo must be a PNG, JPG or WebP image' }, { status: 400 })
    }

    const db = supabaseAdmin()
    const path = logoObjectPath(type)
    const { error: upErr } = await db.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: type.mime, cacheControl: '31536000', upsert: false })
    if (upErr) throw upErr
    const logoUrl = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl

    const { data: previous } = await db
      .from('account_branding')
      .select('logo_url')
      .eq('account_id', accountId)
      .maybeSingle()
    const { error } = await db.from('account_branding').upsert(
      { account_id: accountId, logo_url: logoUrl, updated_by: userId, updated_at: new Date().toISOString() },
      { onConflict: 'account_id' },
    )
    if (error) {
      await db.storage.from(BUCKET).remove([path])
      throw error
    }
    await removeOldLogo(previous?.logo_url)
    return NextResponse.json({ logo_url: logoUrl })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const db = supabaseAdmin()
    const { data: previous } = await db
      .from('account_branding')
      .select('logo_url')
      .eq('account_id', accountId)
      .maybeSingle()
    const { error } = await db
      .from('account_branding')
      .update({ logo_url: null, updated_by: userId, updated_at: new Date().toISOString() })
      .eq('account_id', accountId)
    if (error) throw error
    await removeOldLogo(previous?.logo_url)
    return NextResponse.json({ logo_url: null })
  } catch (err) {
    return toErrorResponse(err)
  }
}
