/**
 * useCertificates.ts — TanStack Query hooks for certificate list, create, preview, delete, renew, and key-possession proof.
 * Wraps the entities API; mutations invalidate certificates and certs-expiring plus
 * the shared post-mutation caches (see invalidateAfterEntityMutation).
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type CertificatePreview, type CertificatePurposePatch } from '../api/entities.api';
import { invalidateAfterEntityMutation } from './useEntityInvalidation';

export function useCertificates(instanceId: string | null) {
  return useQuery({
    queryKey: ['certificates', instanceId],
    queryFn: () =>
      api(instanceId!)
        .getCertificates()
        .then((r) => r.data.data),
    enabled: !!instanceId,
    staleTime: 30_000,
  });
}

export function useCreateCertificate(instanceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (pem: string) => api(instanceId).createCertificate(pem),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['certificates', instanceId] });
      qc.invalidateQueries({ queryKey: ['certs-expiring', instanceId] });
      invalidateAfterEntityMutation(qc, instanceId);
    },
  });
}

/** Parse a PEM server-side without storing it, for the upload preview. */
export function usePreviewCertificate(instanceId: string) {
  return useMutation({
    mutationFn: (pem: string) =>
      api(instanceId)
        .previewCertificate(pem)
        .then((r) => r.data.data as CertificatePreview),
  });
}

export function useDeleteCertificate(instanceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(instanceId).deleteCertificate(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['certificates', instanceId] });
      qc.invalidateQueries({ queryKey: ['certs-expiring', instanceId] });
      invalidateAfterEntityMutation(qc, instanceId);
    },
  });
}

/** Set what a certificate is used for (publish in the allow list, use for login). */
export function useUpdateCertificatePurpose(instanceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ certId, patch }: { certId: string; patch: CertificatePurposePatch }) =>
      api(instanceId).updateCertificatePurpose(certId, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['certificates', instanceId] });
      invalidateAfterEntityMutation(qc, instanceId);
    },
  });
}

/** Prove possession of the private key: the browser must present this certificate (mTLS). */
export function useVerifyCertificatePossession(instanceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (certId: string) => api(instanceId).verifyCertificatePossession(certId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['certificates', instanceId] }),
  });
}

export function useRenewCertificate(instanceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ certId, pem }: { certId: string; pem: string }) =>
      api(instanceId).renewCertificate(certId, pem),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['certificates', instanceId] });
      qc.invalidateQueries({ queryKey: ['certs-expiring', instanceId] });
      invalidateAfterEntityMutation(qc, instanceId);
    },
  });
}
