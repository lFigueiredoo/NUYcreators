import { Suspense } from 'react';
import { CreatorDetailScreen } from '@/features/admin/components/creators-screen';
import { loadCreator } from '@/features/admin/services/console';
import { LoadingBlock } from '@/features/workspace/components/ui/state';
import { requireStaff } from '@/lib/security/authorization';
import { hasCapability } from '@/lib/security/memberships';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: `Creator · ${id}` };
}

export default async function AdminCreatorPage({ params }: { params: Promise<{ id: string }> }) {
  const { roles } = await requireStaff('view-audit');
  const { id } = await params;
  return (
    <Suspense fallback={<LoadingBlock lines={6} />}>
      <CreatorBody id={id} canRemove={hasCapability(roles, 'review-creators')} />
    </Suspense>
  );
}

async function CreatorBody({ id, canRemove }: { id: string; canRemove: boolean }) {
  const creator = await loadCreator(id);
  return <CreatorDetailScreen creator={creator} canRemove={canRemove} />;
}
