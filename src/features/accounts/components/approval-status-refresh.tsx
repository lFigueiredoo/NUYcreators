'use client';

import { useAccountStatusRefresh } from '@/features/auth/components/use-account-status-refresh';

function hasDecision(status: Record<string, unknown>) {
  return status.status === 'active' || status.status === 'rejected';
}

export function ApprovalStatusRefresh({ userId }: { userId: string }) {
  useAccountStatusRefresh('/api/auth/creator-approval', userId, hasDecision);
  return null;
}
