import { currentUser } from '@/lib/appwrite/server';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  try {
    const user = await currentUser();
    if (!user) return Response.json({ verified: false }, { status: 401, headers });

    const sameAccount = user.$id === request.headers.get('X-NUY-Account');
    return Response.json({ verified: sameAccount && user.emailVerification }, { headers });
  } catch {
    return Response.json({ verified: false }, { status: 503, headers });
  }
}
