'use client';

import { useCallback } from 'react';
import { useAccountStatusRefresh } from '@/features/auth/components/use-account-status-refresh';
import type { CreatorApprovalState } from '../services/creator';

export function ApprovalStatusRefresh({
  userId,
  currentStatus,
}: {
  userId: string;
  currentStatus: CreatorApprovalState;
}) {
  const statusChanged = useCallback(
    ({ status }: Record<string, unknown>) =>
      status !== currentStatus &&
      (status === 'active' ||
        status === 'rejected' ||
        status === 'pending_review' ||
        status === 'removed'),
    [currentStatus],
  );
  useAccountStatusRefresh('/api/auth/creator-approval', userId, statusChanged);
  return null;
}
