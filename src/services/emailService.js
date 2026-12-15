import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter;
const escapeHtml = (value) => String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);

function mailer() {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD || !env.SMTP_FROM) return null;
  if (!transporter) transporter = nodemailer.createTransport({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE, auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } });
  return transporter;
}

export async function sendDealerInvitation({ email, name, dealershipName, token }) {
  const client = mailer();
  const invitationUrl = `${env.CLIENT_ORIGIN}/accept-invitation?token=${encodeURIComponent(token)}`;
  if (!client) return { status: 'not_configured', invitationUrl: env.NODE_ENV === 'development' ? invitationUrl : undefined };
  await client.sendMail({
    from: env.SMTP_FROM,
    to: email,
    subject: `Set up your ReVelo account for ${dealershipName}`,
    text: `Hello ${name},\n\nYou have been invited to ReVelo for ${dealershipName}. Set your password within 72 hours: ${invitationUrl}\n\nIf you were not expecting this email, you can ignore it.`,
    html: `<p>Hello ${escapeHtml(name)},</p><p>You have been invited to ReVelo for <strong>${escapeHtml(dealershipName)}</strong>.</p><p><a href="${invitationUrl}">Set your password</a> within 72 hours.</p><p>If you were not expecting this email, you can ignore it.</p>`,
  });
  return { status: 'sent' };
}

export async function sendSellerVerificationRequest({ email, name, registration, token, message }) {
  const client = mailer();
  const verificationUrl = `${env.CLIENT_ORIGIN}/verify-documents?token=${encodeURIComponent(token)}`;
  if (!client) {
    return {
      status: 'not_configured',
      verificationUrl: env.NODE_ENV === 'development' ? verificationUrl : undefined,
    };
  }
  const personalMessage = message
    ? `<td style="padding:16px 20px;background:#f7f8fa;border-left:4px solid #d4a72c;border-radius:4px;"><p style="margin:0 0 6px;color:#475569;font-size:13px;font-weight:700;">A note from the dealership</p><p style="margin:0;color:#334155;font-size:14px;line-height:1.6;white-space:pre-line;">${escapeHtml(message)}</p></td>`
    : '';
  const safeVerificationUrl = escapeHtml(verificationUrl);
  await client.sendMail({
    from: env.SMTP_FROM,
    to: email,
    subject: `Documents requested for your vehicle ${registration}`,
    text: `Hello ${name},\n\nThe ReVelo team needs proof documents to verify your vehicle ${registration}.\n\nUpload documents securely (this link expires in 7 days):\n${verificationUrl}\n\n${message ? `A note from the dealership:\n${message}\n\n` : ''}Your documents will be used only for vehicle verification. If you were not expecting this request, contact the dealership.`,
    html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Securely upload documents to verify vehicle ${escapeHtml(registration)}.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:18px 28px;background:#174f70;color:#ffffff;font-size:16px;font-weight:700;letter-spacing:.04em;">ReVelo <span style="font-size:12px;font-weight:400;letter-spacing:0;color:#dbeafe;">| Seller verification</span></td>
            </tr>
            <tr>
              <td style="padding:30px 28px 12px;">
                <p style="margin:0 0 12px;color:#475569;font-size:15px;">Hello ${escapeHtml(name)},</p>
                <h1 style="margin:0 0 12px;color:#0f172a;font-size:22px;line-height:1.3;">Documents needed for your vehicle</h1>
                <p style="margin:0;color:#475569;font-size:15px;line-height:1.6;">Please upload the requested proof documents to verify vehicle <strong style="color:#0f172a;">${escapeHtml(registration)}</strong>.</p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:22px 28px 10px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td align="center" style="background:#176087;border-radius:7px;">
                      <a href="${safeVerificationUrl}" style="display:inline-block;padding:14px 24px;border:1px solid #176087;border-radius:7px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">Open secure upload form</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:12px 0 0;color:#64748b;font-size:13px;">This secure link expires in 7 days.</p>
              </td>
            </tr>
            ${personalMessage ? `<tr><td style="padding:16px 28px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>${personalMessage}</tr></table></td></tr>` : ''}
            <tr>
              <td style="padding:22px 28px 8px;color:#64748b;font-size:13px;line-height:1.6;">If the button doesn’t work, copy and paste this link into your browser:</td>
            </tr>
            <tr>
              <td style="padding:0 28px 22px;font-size:13px;line-height:1.5;word-break:break-all;">
                <a href="${safeVerificationUrl}" style="color:#176087;">${safeVerificationUrl}</a>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px 24px;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;line-height:1.6;">Your documents will be used only for vehicle verification. If you were not expecting this request, please contact the dealership.</td>
            </tr>
          </table>
          <p style="margin:16px 0 0;color:#94a3b8;font-size:12px;">ReVelo · Secure vehicle verification</p>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  });
  return { status: 'sent' };
}

export async function sendVehicleIntakeRejectionNotice({ email, name, registration, reason }) {
  const client = mailer();
  if (!client) return { status: 'not_configured' };
  await client.sendMail({
    from: env.SMTP_FROM,
    to: email,
    subject: `Update on your vehicle ${registration}`,
    text: `Hello ${name},\n\nWe are unable to accept your vehicle ${registration} following its physical intake.\n\nReason: ${reason}\n\nIf you have questions, please contact the dealership.`,
    html: `<p>Hello ${escapeHtml(name)},</p><p>We are unable to accept your vehicle <strong>${escapeHtml(registration)}</strong> following its physical intake.</p><p>Reason: ${escapeHtml(reason)}</p><p>If you have questions, please contact the dealership.</p>`,
  });
  return { status: 'sent' };
}
