import { cookies } from 'next/headers';
import { currentAccountApproval } from '@/features/accounts/services/creator';
import { currentUser, SESSION_COOKIE } from '@/lib/appwrite/server';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  try {
    const secret = (await cookies()).get(SESSION_COOKIE)?.value;
    const user = secret ? await currentUser() : null;
    if (!secret || !user) return Response.json({ status: null }, { status: 401, headers });
    if (user.$id !== request.headers.get('X-NUY-Account'))
      return Response.json({ status: null }, { status: 403, headers });

    const status = await currentAccountApproval(secret, user.$id);
    return Response.json({ status }, { status: status === 'unavailable' ? 503 : 200, headers });
  } catch {
    return Response.json({ status: null }, { status: 503, headers });
  }
}
