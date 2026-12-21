/**
 * secondary-email-mails.ts – texts of the second-address mails (German, then English): the
 * verification code sent to the new address and the notice to the admin's primary address.
 * Pure: no transport. Dependencies: mailCommon.
 */
import { renderMailBody, subjectPrefix, type RenderedMail } from './mailCommon';

export function renderSecondaryEmailCodeMail(code: string): RenderedMail {
  return {
    subject: `${subjectPrefix()} Bestätigungscode / Confirmation code`,
    ...renderMailBody([
      `Diese Adresse soll als zweite Empfangsadresse im DSF Allow List Portal hinterlegt werden. Ihr Bestätigungscode: ${code} (15 Minuten gültig, einmalig verwendbar). Nicht angefordert? Dann ignorieren Sie diese E-Mail.`,
      `This address is to be added as a second receiving address in the DSF Allow List portal. Your confirmation code: ${code} (valid for 15 minutes, single use). Did not request it? Ignore this e-mail.`,
    ]),
  };
}

export type SecondaryEmailNoticeEvent = 'REQUESTED' | 'ADDED' | 'REMOVED';

export function renderSecondaryEmailNoticeMail(
  event: SecondaryEmailNoticeEvent,
  address: string,
): RenderedMail {
  if (event === 'REQUESTED') {
    return {
      subject: `${subjectPrefix()} Zweite E-Mail-Adresse angefragt / Second e-mail address requested`,
      ...renderMailBody([
        `Für Ihr Konto im DSF Allow List Portal wurde die zweite E-Mail-Adresse ${address} angefragt. Sie erhält Ihre Mails erst, wenn der Bestätigungscode eingegeben wurde. Nicht veranlasst? Dann informieren Sie bitte umgehend einen anderen Administrator.`,
        `The second e-mail address ${address} was requested for your account in the DSF Allow List portal. It receives your mails only once the confirmation code has been entered. Not you? Please tell another administrator right away.`,
      ]),
    };
  }
  const de = event === 'ADDED' ? 'hinzugefügt' : 'entfernt';
  const en = event === 'ADDED' ? 'added' : 'removed';
  return {
    subject: `${subjectPrefix()} Zweite E-Mail-Adresse ${de} / Second e-mail address ${en}`,
    ...renderMailBody([
      `Für Ihr Konto im DSF Allow List Portal wurde eine zweite E-Mail-Adresse ${de}: ${address}. Mails an Sie gehen zusätzlich an diese Adresse; anmelden können Sie sich weiterhin nur mit Ihrer Hauptadresse. Nicht veranlasst? Dann informieren Sie bitte umgehend einen anderen Administrator.`,
      `A second e-mail address was ${en} for your account in the DSF Allow List portal: ${address}. Mails to you also go to this address; you can still sign in only with your main address. Not you? Please tell another administrator right away.`,
    ]),
  };
}
