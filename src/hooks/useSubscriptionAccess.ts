import { useQuery } from '@tanstack/react-query';
import { billingApi } from '@/api/endpoints';
import { useAuth } from '@/auth/AuthProvider';

/**
 * Lightweight hook sharing the cached `['billing-subscription']` query so screens can
 * visually disable write actions (New OS, status transitions, etc.) while in soft read-only mode.
 */
export function useSubscriptionAccess() {
  const { isAuthenticated } = useAuth();

  const query = useQuery({
    queryKey: ['billing-subscription'],
    queryFn: () => billingApi.getSubscription(),
    enabled: isAuthenticated,
    staleTime: 60_000,
    retry: false,
  });

  const subscription = query.data;
  const isReadOnly = Boolean(
    subscription &&
      !subscription.billingExempt &&
      (subscription.readOnly || subscription.status === 'EXPIRED')
  );

  return {
    subscription,
    isReadOnly,
    refetchSubscription: query.refetch,
  };
}
