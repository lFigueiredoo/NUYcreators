import { Suspense } from 'react';
import { AdminRankingScreen } from '@/features/admin/components/ranking-screen';
import { loadStaffRanking } from '@/features/admin/services/ranking';
import { LoadingBlock } from '@/features/workspace/components/ui/state';
import { requireStaff } from '@/lib/security/authorization';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Ranking' };

export default async function AdminRankingPage({
  searchParams,
}: {
  searchParams: Promise<{ campanha?: string | string[] | undefined }>;
}) {
  const { user } = await requireStaff('view-audit');
  const raw = (await searchParams).campanha;
  const campaignId = (Array.isArray(raw) ? raw[0] : raw)?.trim() || null;
  return (
    <Suspense fallback={<LoadingBlock lines={4} />}>
      <RankingBody userId={user.$id} campaignId={campaignId} />
    </Suspense>
  );
}

async function RankingBody({ userId, campaignId }: { userId: string; campaignId: string | null }) {
  const ranking = await loadStaffRanking(userId, campaignId);
  return <AdminRankingScreen ranking={ranking} />;
}
