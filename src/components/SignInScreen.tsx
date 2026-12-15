import React, { useState } from 'react';
import { ShieldCheck, UserCheck } from 'lucide-react';
import { getCachedBrandLogo } from '../contexts/FirebaseContext';
import { LIMITS } from '../types';
import { isValidLogoDataUrl } from '../utils/imageCompress';
import { PWAInstallButton } from './PWAInstallButton';

interface SignInScreenProps {
  onSignInGoogle: () => Promise<void>;
  onSignInName: (name: string) => Promise<void>;
  signingIn: boolean;
  authError: string | null;
}

export const SignInScreen: React.FC<SignInScreenProps> = ({
  onSignInGoogle,
  onSignInName,
  signingIn,
  authError,
}) => {
  const [loginName, setLoginName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const cachedLogo = getCachedBrandLogo();
  const hasCustomLogo = Boolean(cachedLogo && isValidLogoDataUrl(cachedLogo));

  const handleNameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = loginName.trim().replace(/\s+/g, ' ');
    if (cleanName.length < 3) {
      setLocalError('يرجى كتابة الاسم المسجل الصحيح (3 أحرف على الأقل).');
      return;
    }
    setLocalError(null);
    await onSignInName(cleanName);
  };

  const displayError = localError || authError;

  return (
    <div
      className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden bg-slate-50 dark:bg-[#111113] text-slate-900 dark:text-[#F4F4F5] px-5 py-8"
      dir="rtl"
    >
      {/* Subtle radial glow behind brand centerpiece */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(245,158,11,0.14),transparent_60%)] dark:bg-[radial-gradient(circle_at_50%_38%,rgba(245,158,11,0.16),transparent_58%)]"
      />

      <main className="relative z-10 w-full max-w-sm flex flex-col items-center text-center">
        {/* Animated Brand Logo */}
        <div className="relative flex items-center justify-center h-32 w-32 mb-5">
          <div
            aria-hidden="true"
            className="animate-munjiz-halo absolute inset-2 rounded-full bg-amber-500/20 blur-xl"
          />

          <svg
            aria-hidden="true"
            viewBox="0 0 128 128"
            className="animate-munjiz-orbit absolute inset-0 h-full w-full text-amber-500/45"
          >
            <circle
              cx="64"
              cy="64"
              r="58"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray="18 14 6 14"
              strokeLinecap="round"
            />
          </svg>

          <div className="animate-munjiz-float relative h-22 w-22 rounded-[26px] bg-[#1C1C1F] border border-amber-500/40 shadow-2xl shadow-amber-500/15 flex items-center justify-center overflow-hidden p-2">
            {hasCustomLogo ? (
              <img
                src={cachedLogo}
                alt="شعار البرنامج"
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain rounded-2xl"
              />
            ) : (
              <svg
                viewBox="0 0 64 64"
                className="h-12 w-12"
                fill="none"
                aria-label="شعار تطبيق مُنجز"
              >
                <rect
                  x="14"
                  y="12"
                  width="36"
                  height="42"
                  rx="8"
                  fill="#111113"
                  stroke="#F59E0B"
                  strokeWidth="3"
                />
                <path
                  d="M24 12V9a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v3"
                  stroke="#F59E0B"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <path
                  d="M23 30l6 6 13-13"
                  stroke="#F59E0B"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M23 44h18"
                  stroke="#F4F4F5"
                  strokeOpacity="0.8"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>
            )}
          </div>
        </div>

        {/* App Name */}
        <h1 className="text-4xl sm:text-[2.75rem] font-black font-display tracking-tight text-slate-900 dark:text-[#F4F4F5]">
          مُنجز
        </h1>
        <p className="mt-1.5 text-sm font-semibold text-slate-500 dark:text-zinc-400">
          إدارة الشغل والحسابات
        </p>

        {/* Name-Only Sign-In Panel */}
        <div className="mt-7 w-full rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-[#1C1C1F]/95 backdrop-blur-md p-5 shadow-xl shadow-black/5 dark:shadow-black/40 space-y-4">
          <div className="flex items-center justify-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-400">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>دخول خاص بالأسماء المعتمدة فقط</span>
          </div>

          {displayError && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300 text-right leading-relaxed">
              {displayError}
            </div>
          )}

          {/* Single Name Form */}
          <form onSubmit={(e) => void handleNameSubmit(e)} className="space-y-3.5 text-right">
            <div>
              <label
                htmlFor="munjiz-login-name"
                className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1.5"
              >
                الاسم للدخول
              </label>
              <div className="relative">
                <UserCheck className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4.5 w-4.5 text-amber-500" />
                <input
                  id="munjiz-login-name"
                  type="text"
                  required
                  minLength={3}
                  maxLength={LIMITS.USERNAME_MAX}
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  autoComplete="username"
                  dir="auto"
                  placeholder="اكتب اسمك المسجل (مثال: أحمد)"
                  className="w-full min-h-[52px] rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] pr-11 pl-4 text-center text-base font-bold text-slate-900 dark:text-[#F4F4F5] placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-500 px-5 py-3 text-sm font-black text-[#111113] hover:bg-amber-400 active:scale-[0.97] disabled:opacity-60 transition-all cursor-pointer shadow-lg shadow-amber-500/15"
            >
              <UserCheck className="h-4.5 w-4.5 shrink-0" />
              <span>{signingIn ? 'جاري التحقق من الاسم...' : 'دخول بالاسم'}</span>
            </button>
          </form>

          {/* Compact Android Install & Main Admin Gmail Sign-In */}
          <div className="pt-3 border-t border-slate-100 dark:border-white/[0.08] space-y-2">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                void onSignInGoogle();
              }}
              disabled={signingIn}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 dark:text-zinc-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-100 dark:hover:bg-white/[0.04] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <span>دخول الأدمن الرئيسي (Gmail)</span>
            </button>
          </div>

          <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
            أي محاولة دخول باسم غير مسجل يتم رصدها وإبلاغ الإدارة فوراً
          </p>
        </div>
      </main>
    </div>
  );
};
