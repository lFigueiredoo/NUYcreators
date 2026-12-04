import { NextResponse } from 'next/server';
import { mediaConfigured, readMediaFile } from '@/lib/appwrite/media';
import { normalizeInfluencerHandle } from '@/features/public-landing/influencer-roster';
import { readInfluencerEntries } from '@/features/public-landing/services/influencers';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  if (normalizeInfluencerHandle(handle) !== handle || !mediaConfigured())
    return new NextResponse(null, { status: 404 });

  const fileId = (await readInfluencerEntries()).find((entry) => entry.handle === handle)?.fileId;
  const search = new URL(request.url).search;
  if (!fileId || (search && search !== `?v=${encodeURIComponent(fileId)}`))
    return new NextResponse(null, { status: 404 });

  const file = await readMediaFile(fileId);
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.contentType))
    return new NextResponse(null, { status: 404 });
  return new NextResponse(file.bytes, {
    headers: {
      'Content-Type': file.contentType,
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
    },
  });
}
