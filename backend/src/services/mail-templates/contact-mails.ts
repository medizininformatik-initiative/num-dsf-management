/**
 * contact-mails.ts – text of the contact e-mail verification mail (German, then
 * English). Names only the organization that listed the address; no other
 * personal data. Pure: no transport.
 * Dependencies: mailCommon.
 */
import { renderMailBody, subjectPrefix, type RenderedMail } from './mailCommon';

export function renderContactVerificationMail(opts: {
  orgName: string;
  orgIdentifier: string;
  verifyUrl: string;
}): RenderedMail {
  const org = `${opts.orgName} (${opts.orgIdentifier})`;
  return {
    subject: `${subjectPrefix()} E-Mail-Adresse bestätigen / Confirm your e-mail address`,
    ...renderMailBody([
      `Die Einrichtung ${org} hat diese E-Mail-Adresse im DSF Allow List Portal als Kontakt hinterlegt. Bitte bestätigen Sie die Adresse über diesen Link (7 Tage gültig):\n${opts.verifyUrl}\nNicht erwartet? Dann ignorieren Sie diese E-Mail.`,
      `The organization ${org} listed this e-mail address as a contact in the DSF Allow List portal. Please confirm the address with this link (valid for 7 days):\n${opts.verifyUrl}\nNot expecting this? Ignore this e-mail.`,
    ]),
  };
}
