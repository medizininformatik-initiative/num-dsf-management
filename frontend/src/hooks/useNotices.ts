/**
 * useNotices.ts – the login notices of the active instance (polled every
 * minute, refreshed on focus) and the dismiss mutation, which removes the
 * notice from the cache at once and refetches afterwards.
 * Dependencies: notices.api, useAuthStore, TanStack Query.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { noticesApi, type Notice } from '../api/notices.api';
import { useAuthStore } from '../stores/auth.store';

export const noticesKey = (instanceId: string | null) => ['notices', instanceId] as const;

export function useNotices(instanceId: string | null) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  return useQuery({
    queryKey: noticesKey(instanceId),
    queryFn: () => noticesApi.list(instanceId).then((r) => r.data.data),
    enabled: isAuthenticated,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useDismissNotice(instanceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => noticesApi.dismiss(key, instanceId),
    onMutate: async (key) => {
      await qc.cancelQueries({ queryKey: noticesKey(instanceId) });
      const previous = qc.getQueryData<Notice[]>(noticesKey(instanceId));
      qc.setQueryData<Notice[]>(noticesKey(instanceId), (old) =>
        old?.filter((n) => n.key !== key),
      );
      return { previous };
    },
    onError: (_e, _key, ctx) => {
      if (ctx?.previous) qc.setQueryData(noticesKey(instanceId), ctx.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: noticesKey(instanceId) }),
  });
}
