import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { store } from '../db/store.js';
import jwt from 'jsonwebtoken';
import { generateToken, authenticate, getJwtSecret } from '../middleware/auth.js';
import { EmailService } from '../services/emailService.js';

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Account creation is a 3-step flow:
 *   1. POST /send-otp   {name, email}        -> e-mails a 6-digit code
 *   2. POST /verify-otp {email, otp}         -> returns a short-lived registrationToken
 *   3. POST /register   {name, email, password, registrationToken} -> creates the account
 * A password can only be set after the e-mail address was verified.
 */

// Send / Resend OTP
router.post('/send-otp', async (req, res) => {
  try {
    const { email, name, purpose } = req.body || {};
    if (!email || !EMAIL_RE.test(String(email).trim())) {
      res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'A valid email address is required.' } });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (purpose === 'register' || name !== undefined) {
      if (!name || !String(name).trim()) {
        res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Please enter your name.' } });
        return;
      }
      if (store.getUserByEmail(normalizedEmail)) {
        res.status(400).json({ success: false, error: { code: 'USER_EXISTS', message: 'An account with this email already exists. Please sign in instead.' } });
        return;
      }
    }

    const result = await EmailService.sendOTP(normalizedEmail);
    res.json({ success: true, message: result.message, previewOtp: result.previewOtp });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: { code: 'OTP_SEND_FAILED', message: err.message || 'Failed to send OTP' }
    });
  }
});

// Verify OTP
router.post('/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    if (!email || !otp) {
      res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Email and verification code are required.' } });
      return;
    }

    const result = EmailService.verifyOTP(email, otp);
    if (!result.success) {
      res.status(400).json({ success: false, error: { code: 'INVALID_OTP', message: result.message } });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = store.getUserByEmail(normalizedEmail);
    if (user) {
      // Legacy accounts that were created but never verified
      store.updateUser(user.id, { isEmailVerified: true });
      user.isEmailVerified = true;
      res.json({ success: true, message: 'Email successfully verified.', user, token: generateToken(user) });
      return;
    }

    const registrationToken = jwt.sign({ purpose: 'registration', email: normalizedEmail }, getJwtSecret(), { expiresIn: '15m' });
    res.json({ success: true, verified: true, message: 'Email verified. You can now create your password.', registrationToken });
  } catch (err) {
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: err.message || 'Verification failed' } });
  }
});

// Register User (only after the e-mail address was verified)
router.post('/register', async (req, res) => {
  try {
    const { email, password, name, registrationToken } = req.body || {};
    if (!email || !password || !name) {
      res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Name, email, and password are required.' } });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    let decoded;
    try {
      decoded = jwt.verify(registrationToken || '', getJwtSecret());
    } catch {
      res.status(403).json({ success: false, error: { code: 'EMAIL_NOT_VERIFIED', message: 'Email verification is required (or expired). Please verify your email with the OTP first.' } });
      return;
    }
    if (decoded.purpose !== 'registration' || decoded.email !== normalizedEmail) {
      res.status(403).json({ success: false, error: { code: 'EMAIL_NOT_VERIFIED', message: 'This verification does not match the email address.' } });
      return;
    }

    if (String(password).length < 8) {
      res.status(400).json({ success: false, error: { code: 'WEAK_PASSWORD', message: 'Password must be at least 8 characters long.' } });
      return;
    }

    if (store.getUserByEmail(normalizedEmail)) {
      res.status(400).json({ success: false, error: { code: 'USER_EXISTS', message: 'An account with this email address already exists.' } });
      return;
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const newUser = {
      id: `USR-${Date.now()}`,
      email: normalizedEmail,
      name: String(name).trim(),
      isEmailVerified: true,
      isGuest: false,
      createdAt: new Date().toISOString()
    };
    store.createUser(newUser, passwordHash);

    res.status(201).json({ success: true, user: newUser, token: generateToken(newUser), message: 'Account created successfully.' });
  } catch (err) {
    res.status(400).json({ success: false, error: { code: 'REGISTRATION_FAILED', message: err.message || 'Registration failed' } });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      res.status(400).json({
        success: false,
        error: { code: 'BAD_REQUEST', message: 'Email and password are required.' }
      });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = store.getUserByEmail(normalizedEmail);
    if (!user) {
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' }
      });
      return;
    }

    const hash = store.getUserPasswordHash(user.id);
    if (!hash) {
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' }
      });
      return;
    }

    const isMatch = await bcrypt.compare(password, hash);
    if (!isMatch) {
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' }
      });
      return;
    }

    const token = generateToken(user);
    res.json({ success: true, user, token });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: err.message || 'Login failed' }
    });
  }
});

// Guest Login
router.post('/guest', async (_req, res) => {
  try {
    let guestUser = store.getUserByEmail('guest.demo@dbvision.ai');
    if (!guestUser) {
      const salt = await bcrypt.genSalt(10);
      const hash = await bcrypt.hash('GuestDemo2026Pass!', salt);
      guestUser = {
        id: 'USR-GUEST-001',
        email: 'guest.demo@dbvision.ai',
        name: 'Guest Reviewer (Demo Workspace)',
        isEmailVerified: true,
        isGuest: true,
        createdAt: new Date().toISOString()
      };
      store.createUser(guestUser, hash);
    }

    const token = generateToken(guestUser);
    res.json({ success: true, user: guestUser, token });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: err.message || 'Guest login failed' }
    });
  }
});

// Get Current User Profile
router.get('/me', authenticate, (req, res) => {
  res.json({ success: true, user: req.user });
});

export default router;
