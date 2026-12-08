import { cookies } from 'next/headers';
import { loadSubmission } from '@/features/admin/services/console';
import {
  looksLikeFormat,
  MEDIA_ID_PATTERN,
  MEDIA_MAX_BYTES,
} from '@/features/workspace/domain/media';
import { mediaConfigured, readMediaFile } from '@/lib/appwrite/media';
import { currentUser, SESSION_COOKIE } from '@/lib/appwrite/server';
import { sessionRoles } from '@/lib/security/authorization';
import { hasCapability } from '@/lib/security/memberships';

export const dynamic = 'force-dynamic';

const privateHeaders = { 'Cache-Control': 'private, no-store' };
const extensions = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const fail = (status: number) => new Response(null, { status, headers: privateHeaders });
  try {
    const secret = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!secret) return fail(401);
    const user = await currentUser();
    if (!user) return fail(401);
    if (!hasCapability(await sessionRoles(secret, user.$id), 'moderate')) return fail(403);

    const { id } = await params;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(id)) return fail(404);
    if (!mediaConfigured()) return fail(503);

    // A Function administrativa confirma a origem do print no histórico da
    // revisão atual. A URL recebe só o ID do envio, nunca um ID de arquivo.
    const result = await loadSubmission(id);
    if (!result.ok) return fail(503);
    const item = result.value.item;
    if (
      item?.submissionId !== id ||
      item.printAvailable !== true ||
      !MEDIA_ID_PATTERN.test(item.fileId)
    )
      return fail(404);

    const file = await readMediaFile(item.fileId);
    const extension = file && extensions.get(file.contentType);
    if (
      !file ||
      !extension ||
      file.bytes.byteLength > MEDIA_MAX_BYTES ||
      !looksLikeFormat(extension, new Uint8Array(file.bytes).subarray(0, 16))
    )
      return fail(404);

    return new Response(file.bytes, {
      headers: {
        ...privateHeaders,
        'Content-Type': file.contentType,
        'Content-Length': String(file.bytes.byteLength),
        'Content-Disposition': `inline; filename="print.${extension}"`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return fail(503);
  }
}
