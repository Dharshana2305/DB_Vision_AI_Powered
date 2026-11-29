import nodemailer from 'nodemailer';
import crypto from 'crypto';

// In-memory OTP storage (normalized email -> record)
const otpStore = new Map();

function hashOtp(otp) {
  return crypto.createHash('sha256').update(otp).digest('hex');
}


/**
 * Cleans up commonly mistyped SMTP settings, e.g. "://gmail.com", "https://smtp.gmail.com",
 * "gmail.com" or an app password pasted with spaces ("abcd efgh ijkl mnop").
 */
export function resolveSmtpConfig() {
  let host = (process.env.EMAIL_HOST || '').trim();
  const user = (process.env.EMAIL_USER || '').trim();
  const pass = (process.env.EMAIL_PASSWORD || '').replace(/\s+/g, '');
  let port = Number(process.env.EMAIL_PORT) || 587;

  host = host.replace(/^[a-z]+:\/\//i, '').replace(/^:?\/+/, '').replace(/\/.*$/, '').replace(/:\d+$/, '').trim();
  const lower = host.toLowerCase();
  if (lower === 'gmail.com' || lower === 'googlemail.com' || lower === 'smtp.googlemail.com') host = 'smtp.gmail.com';
  if (lower === 'outlook.com' || lower === 'hotmail.com' || lower === 'office365.com') host = 'smtp.office365.com';
  if (lower === 'yahoo.com') host = 'smtp.mail.yahoo.com';
  if (!host && /@(gmail|googlemail)\.com$/i.test(user)) host = 'smtp.gmail.com';

  return { host, port, user, pass, configured: Boolean(host && user && pass) };
}

function explainSmtpError(err, host) {
  const msg = err?.message || String(err);
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) {
    return `The mail server "${host}" could not be found. Set EMAIL_HOST to a valid SMTP host such as smtp.gmail.com (no "https://").`;
  }
  if (/EAUTH|535|Invalid login|Username and Password not accepted/i.test(msg)) {
    return 'The mail server rejected the login. For Gmail use a 16-character App Password (not your normal password) and enable 2-Step Verification.';
  }
  if (/ETIMEDOUT|ECONNREFUSED|ESOCKET|Greeting never received/i.test(msg)) {
    return `Could not connect to ${host}. Check EMAIL_PORT (587 or 465) and your network/firewall.`;
  }
  return msg;
}

export class EmailService {
  /**
   * Validates email provider configuration at startup.
   */
  static validateEmailConfig() {
    const { host, user, pass } = resolveSmtpConfig();

    if (host || user || pass) {
      if (!host || !user || !pass) {
        console.warn(
          '[EMAIL CONFIG WARNING] Partial SMTP configuration detected. ' +
          'EMAIL_HOST, EMAIL_USER, and EMAIL_PASSWORD must all be specified for real SMTP delivery.'
        );
      } else {
        console.log(`[EMAIL CONFIG] SMTP provider configured for ${host}:${process.env.EMAIL_PORT || 587}`);
      }
    } else {
      console.log('[EMAIL CONFIG] No SMTP provider configured. Operating in Development Local Verification Mode.');
    }
  }

  /**
   * Generates a 6-digit OTP and sends it via SMTP if configured,
   * or securely provides it in development mode with clear disclosure.
   */
  static async sendOTP(email) {
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new Error('Valid email address is required.');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = otpStore.get(normalizedEmail);
    const now = Date.now();

    // Abuse protection & resend rate limiting: 60s cooldown
    if (existing && now - existing.lastResentAt < 60000) {
      const waitSeconds = Math.ceil((60000 - (now - existing.lastResentAt)) / 1000);
      throw new Error(`Please wait ${waitSeconds} seconds before requesting another verification code.`);
    }

    // Generate secure 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();
    const hashedOtp = hashOtp(otp);
    const expiresAt = now + 10 * 60 * 1000; // 10 minutes

    otpStore.set(normalizedEmail, {
      email: normalizedEmail,
      hashedOtp,
      createdAt: now,
      expiresAt,
      attempts: 0,
      lastResentAt: now
    });

    const { host, port, user, pass, configured: isSmtpConfigured } = resolveSmtpConfig();
    const fromAddress = process.env.EMAIL_FROM || user || 'no-reply@dbvision.ai';
    const isDev = process.env.NODE_ENV !== 'production';

    const subject = 'Your Verification Code - DB Vision AI';
    const textContent = `Your verification code is: ${otp}\n\nThis code will expire in 10 minutes. If you did not request this, please ignore this email.`;
    const htmlContent = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px; background-color: #ffffff;">
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Email Verification</h2>
        <p style="color: #475569; font-size: 14px;">Use the verification code below to complete your sign-in to <strong>DB Vision AI</strong>.</p>
        <div style="background: #f8fafc; border: 1px solid #cbd5e1; padding: 18px; text-align: center; border-radius: 6px; margin: 24px 0;">
          <span style="font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #0284c7; font-family: monospace;">${otp}</span>
        </div>
        <p style="color: #64748b; font-size: 12px; margin-bottom: 0;">This code will expire in <strong>10 minutes</strong>. Never share this code with anyone.</p>
      </div>
    `;

    if (isSmtpConfigured) {
      try {
        const transporter = nodemailer.createTransport({
          host,
          port,
          secure: port === 465,
          auth: { user, pass },
          connectionTimeout: 10000,
          greetingTimeout: 5000
        });

        await transporter.sendMail({
          from: `"DB Vision AI" <${fromAddress}>`,
          to: normalizedEmail,
          subject,
          text: textContent,
          html: htmlContent
        });

        return {
          success: true,
          message: `Verification code sent to ${normalizedEmail}.`
        };
      } catch (err) {
        const reason = explainSmtpError(err, host);
        console.error('SMTP email delivery failure:', err.message);
        if (isDev) {
          // Local/demo runs must not be blocked by mail setup: reveal the code on screen, and say so honestly.
          console.log(`[DEV MODE - SMTP FAILED] Verification OTP for ${normalizedEmail}: ${otp}`);
          return {
            success: true,
            isDevMode: true,
            message: `The email could not be delivered (${reason}) Use the development code shown below.`,
            previewOtp: otp
          };
        }
        throw new Error(`Failed to deliver verification email: ${reason}`);
      }
    } else {
      // In development when SMTP is unconfigured:
      if (isDev) {
        console.log(`[DEV MODE - SMTP UNCONFIGURED] Verification OTP for ${normalizedEmail}: ${otp}`);
        return {
          success: true,
          isDevMode: true,
          message: `Development mode: SMTP is not configured. Verification code is ${otp}`,
          previewOtp: otp
        };
      } else {
        throw new Error('SMTP email delivery is not configured on this production server. Set EMAIL_HOST, EMAIL_USER, and EMAIL_PASSWORD.');
      }
    }
  }

  /**
   * Verifies the OTP code provided by the user.
   */
  static verifyOTP(email, inputOtp) {
    if (!email || !inputOtp) {
      return { success: false, message: 'Email and verification code are required.' };
    }

    const normalizedEmail = email.trim().toLowerCase();
    const record = otpStore.get(normalizedEmail);

    if (!record) {
      return { success: false, message: 'No verification code requested for this email or it has expired.' };
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(normalizedEmail);
      return { success: false, message: 'Verification code has expired. Please request a new code.' };
    }

    if (record.attempts >= 5) {
      otpStore.delete(normalizedEmail);
      return { success: false, message: 'Too many incorrect attempts. For security, please request a new verification code.' };
    }

    record.attempts += 1;

    const inputHash = hashOtp(inputOtp.trim());
    if (inputHash !== record.hashedOtp) {
      const remaining = 5 - record.attempts;
      return {
        success: false,
        message: `Invalid verification code. ${remaining} attempt(s) remaining.`
      };
    }

    // OTP verified successfully
    otpStore.delete(normalizedEmail);
    return { success: true, message: 'Email verified successfully.' };
  }
}
