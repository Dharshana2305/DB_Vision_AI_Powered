import React, { useState } from 'react';
import { Database, ShieldCheck, Sparkles, Cpu, ArrowRight, KeyRound, CheckCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api.js';

export const AuthPage = () => {
  const { login, register, guestLogin, setAuthenticatedUser } = useAuth();
  // modes: login -> register (name + email) -> otp -> password
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpMessage, setOtpMessage] = useState('');
  const [previewOtp, setPreviewOtp] = useState(undefined);
  const [registrationToken, setRegistrationToken] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const switchMode = next => {
    setMode(next);
    setError('');
    setOtpMessage('');
    setPreviewOtp(undefined);
    if (next === 'login' || next === 'register') {
      setOtpCode('');
      setPassword('');
      setConfirmPassword('');
      setRegistrationToken('');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      if (mode === 'login') {
        await login(email, password);
      } else if (mode === 'register') {
        // Step 1: name + email -> send OTP
        const res = await api.sendOtp(email.trim(), name.trim());
        setOtpMessage(res.message || 'Verification code sent.');
        setPreviewOtp(res.previewOtp);
        setOtpCode('');
        setMode('otp');
      } else if (mode === 'otp') {
        // Step 2: verify OTP
        const res = await api.verifyOtp(email.trim(), otpCode);
        if (res.token && res.user) {
          setAuthenticatedUser(res.user, res.token);
        } else if (res.registrationToken) {
          setRegistrationToken(res.registrationToken);
          setOtpMessage('');
          setPreviewOtp(undefined);
          setMode('password');
        } else {
          throw new Error('Verification did not complete. Please try again.');
        }
      } else if (mode === 'password') {
        // Step 3: create password (only reachable after a verified OTP)
        if (password.length < 8) throw new Error('Password must be at least 8 characters long.');
        if (password !== confirmPassword) throw new Error('Passwords do not match.');
        await register(name.trim(), email.trim(), password, registrationToken);
      }
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.sendOtp(email.trim(), name.trim());
      setOtpMessage(res.message);
      setPreviewOtp(res.previewOtp);
    } catch (err) {
      setError(err.message || 'Resend OTP failed');
    } finally {
      setLoading(false);
    }
  };

  const handleGuest = async () => {
    setError('');
    setLoading(true);
    try {
      await guestLogin();
    } catch (err) {
      setError(err.message || 'Guest login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md">
        {/* Brand Header */}
        <div className="text-center mb-6">
          <div className="w-12 h-12 rounded-lg bg-slate-900 flex items-center justify-center text-white mx-auto mb-3">
            <Database className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">DB Vision</h1>
          <p className="text-xs text-slate-500 mt-1">
            AI-Powered Database Reviewer & Optimization Platform
          </p>
        </div>

        {/* Demo Fast Track Banner */}
        <div className="mb-4 p-3.5 rounded-lg bg-white border border-slate-200">
          <div className="flex items-start gap-3">
            <Sparkles className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <h4 className="text-xs font-semibold text-slate-900">Instant Demo Access</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Evaluate features immediately with a preconfigured guest session.
              </p>
              <button
                id="btn-guest-login"
                type="button"
                onClick={handleGuest}
                disabled={loading}
                className="mt-2.5 w-full py-1.5 px-3 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <span>Launch Demo Workspace</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Auth Form Card */}
        <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs">
          {(mode === 'login' || mode === 'register') && (
            <div className="flex border-b border-slate-200 mb-5">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`flex-1 pb-2.5 text-xs font-semibold text-center transition-colors relative ${
                  mode === 'login' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Sign In
                {mode === 'login' && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-slate-900"></span>
                )}
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`flex-1 pb-2.5 text-xs font-semibold text-center transition-colors relative ${
                  mode === 'register' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Create Account
                {mode === 'register' && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-slate-900"></span>
                )}
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          )}

          {otpMessage && mode === 'otp' && (
            <div className="mb-4 p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
              <CheckCircle className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <div>
                <p>{otpMessage}</p>
                {previewOtp && (
                  <p className="font-mono text-xs mt-1 text-emerald-900 font-semibold">
                    Dev Code: <span className="bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300">{previewOtp}</span>
                  </p>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="engineer@enterprise.com"
                  className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                />
              </div>
            )}

            {mode === 'login' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                />
              </div>
            )}

            {mode === 'register' && (
              <p className="text-[11px] text-slate-500">We will email a 6-digit code to verify this address. You choose your password after verification.</p>
            )}

            {mode === 'password' && (
              <div className="space-y-3">
                <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
                  <CheckCircle className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                  <span><strong>{email}</strong> is verified. Create a password to finish your account.</span>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Create Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Confirm Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                  />
                </div>
              </div>
            )}

            {mode === 'otp' && (
              <div className="space-y-3">
                <div className="text-center py-2">
                  <KeyRound className="w-8 h-8 text-slate-700 mx-auto mb-2" />
                  <h3 className="text-sm font-semibold text-slate-900">Enter Verification Code</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Enter 6-digit OTP code sent to <strong>{email}</strong></p>
                </div>

                <div>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={otpCode}
                    onChange={e => setOtpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                    className="w-full tracking-[10px] text-center text-lg font-mono font-bold px-3 py-2 rounded-md bg-slate-50 border border-slate-300 text-slate-900 focus:outline-none focus:border-slate-500"
                  />
                </div>

                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    &larr; Back
                  </button>
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={loading}
                    className="text-blue-600 hover:text-blue-800 font-semibold"
                  >
                    Resend Code
                  </button>
                </div>
              </div>
            )}

            <button
              id="btn-auth-submit"
              type="submit"
              disabled={loading}
              className="w-full py-2 px-4 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-50 mt-2"
            >
              {loading
                ? 'Processing...'
                : mode === 'login'
                ? 'Sign In to Workspace'
                : mode === 'register'
                ? 'Send Verification OTP'
                : mode === 'otp'
                ? 'Verify Code'
                : 'Create Account'}
            </button>
          </form>
        </div>

        {/* Feature Highlights Footer */}
        <div className="mt-6 flex items-center justify-center gap-6 text-[11px] text-slate-500">
          <div className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-slate-600" />
            <span>Local Ollama AI</span>
          </div>
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-slate-600" />
            <span>Evidence-Based</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-slate-600" />
            <span>Multi-Engine SQL</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
