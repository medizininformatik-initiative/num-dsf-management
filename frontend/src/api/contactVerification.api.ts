/**
 * contactVerification.api.ts – public confirmation of a contact's e-mail address
 * No Authorization header: the one-time token from the mail is the credential.
 * Dependencies: axios.
 */
import axios from 'axios';

// VITE_API_URL already includes /api/v1 (e.g. http://localhost/api/v1)
const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

export const contactVerificationApi = {
  confirm: (token: string) =>
    axios.post<{ data: { organizationName: string } }>(`${BASE}/contact-verification/confirm`, {
      token,
    }),
};
