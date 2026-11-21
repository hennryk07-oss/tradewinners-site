/**
 * SEVEN 7 no-domain transactional email gateway.
 *
 * 1. In Apps Script, open Project Settings > Script properties.
 * 2. Add SEVEN7_MAILER_SECRET with a long random value.
 * 3. Deploy > New deployment > Web app.
 * 4. Execute as: Me. Who has access: Anyone.
 * 5. Copy the /exec URL into the Cloudflare Worker secret SEVEN7_EMAIL_WEBHOOK_URL.
 *
 * This script sends only to one recipient per request and never stores member data.
 */
function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const expected = PropertiesService.getScriptProperties().getProperty('SEVEN7_MAILER_SECRET');
    if (!expected || !payload.secret || !constantTimeEqual_(String(payload.secret), expected)) {
      return output_({ ok: false, error: 'unauthorized' });
    }
    const to = String(payload.to || '').trim();
    const subject = String(payload.subject || '').trim().slice(0, 180);
    const text = String(payload.text || '').slice(0, 12000);
    const html = String(payload.html || '').slice(0, 24000);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || !subject || (!text && !html)) {
      return output_({ ok: false, error: 'invalid_message' });
    }
    if (MailApp.getRemainingDailyQuota() < 1) {
      return output_({ ok: false, error: 'daily_quota_exhausted' });
    }
    MailApp.sendEmail({
      to: to,
      subject: subject,
      body: text || 'This SEVEN 7 notification is best viewed in an HTML-capable email client.',
      htmlBody: html || undefined,
      name: 'SEVEN 7 Trading Notifications'
    });
    return output_({ ok: true });
  } catch (err) {
    return output_({ ok: false, error: 'send_failed' });
  }
}
function constantTimeEqual_(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function output_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
