/**
 * mail.service.ts – sends the login-code (OTP) mail via Nodemailer
 * Dependencies: nodemailer, lib/secondaryRecipients, .env (SMTP_*), mail-templates/mailCommon
 *
 * In dev: Mailhog on port 1025 (no auth required)
 * In prod: SMTP relay (e.g. Sendgrid) via SMTP_USER + SMTP_PASS
 */
import nodemailer from 'nodemailer';
import { skipUndeliverableRecipients } from '../lib/mailRecipients';
import { withSecondaryAddresses } from '../lib/secondaryRecipients';
import { renderMailBody, subjectPrefix, type RenderedMail } from './mail-templates/mailCommon';

const transporter = skipUndeliverableRecipients(
  nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'mail',
    port: parseInt(process.env.SMTP_PORT || '1025'),
    secure: false,
    auth: process.env.SMTP_USER
      ? {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        }
      : undefined,
  }),
);

export async function sendOtpEmail(to: string, code: string): Promise<void> {
  const mail = renderOtpMail(code, process.env.DSF_ENVIRONMENT || 'TEST');
  const recipients = await withSecondaryAddresses(to);
  await transporter.sendMail({
    from: process.env.MAIL_FROM || 'noreply@dsf-allowlist.local',
    to: recipients.join(','),
    ...mail,
  });
}

function renderOtpMail(code: string, environment: string): RenderedMail {
  return {
    subject: `${subjectPrefix(environment)} Anmeldecode / Login code`,
    ...renderMailBody([
      `Ihr Anmeldecode: ${code} (10 Minuten gültig, einmalig verwendbar). Nicht angefordert? Dann ignorieren Sie diese E-Mail.`,
      `Your login code: ${code} (valid for 10 minutes, single use). Did not request it? Ignore this e-mail.`,
    ]),
  };
}
