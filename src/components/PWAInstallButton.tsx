import React, { useState } from 'react';
import { Check, Copy, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  if (isInstalled) {
    return null;
  }

  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          title="تنزيل التطبيق على الموبايل"
          aria-label="تنزيل التطبيق على الموبايل"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-[#111113] hover:bg-amber-400 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Smartphone className="h-4 w-4 shrink-0" />
          <Download className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xs:inline">تثبيت</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-[#111113] px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-[#F4F4F5] hover:border-amber-500/50 hover:bg-slate-200/70 dark:hover:bg-white/[0.04] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="h-7 w-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-500 flex items-center justify-center shrink-0">
            <Smartphone className="h-4 w-4" />
          </span>
          <span>تنزيل التطبيق على الموبايل</span>
          <Download className="h-4 w-4 text-amber-600 dark:text-amber-500 shrink-0" />
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#1C1C1F] border border-slate-200 dark:border-white/[0.08] p-6 shadow-2xl text-right"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-10 w-10 rounded-xl bg-amber-500/15 flex items-center justify-center text-amber-600 dark:text-amber-500">
                  <Smartphone className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-[#F4F4F5]">
                    تنزيل وتثبيت التطبيق على الموبايل
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    يعمل بأيقونة مستقلة وبدون إنترنت (PWA)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="إغلاق"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                <li className="flex items-center gap-2">
                  <span className="font-mono-nums font-bold text-amber-600 dark:text-amber-500">1.</span>
                  <span>اضغط على زر المشاركة</span>
                  <Share className="h-4 w-4 text-amber-600 dark:text-amber-500 shrink-0" />
                  <span>في شريط Safari.</span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="font-mono-nums font-bold text-amber-600 dark:text-amber-500">2.</span>
                  <span>اختر <strong>إضافة إلى الشاشة الرئيسية</strong> (Add to Home Screen).</span>
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3">
                <ol className="space-y-2.5 text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="font-mono-nums font-bold text-amber-600 dark:text-amber-500">1.</span>
                    <span>افتح رابط التطبيق في متصفح <strong>Chrome</strong> على هاتفك الأندرويد.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-nums font-bold text-amber-600 dark:text-amber-500">2.</span>
                    <span>اضغط على قائمة المتصفح (⋮) ثم اختر <strong>تثبيت التطبيق</strong> (Install App) ليتم تثبيته مباشرة على الجهاز والعمل بدون نت.</span>
                  </li>
                </ol>

                <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3 text-xs text-slate-700 dark:text-zinc-300 leading-relaxed">
                  ملاحظة: التثبيت المباشر يضيف التطبيق كبرنامج موبايل مستقل يعمل بدون نت (PWA). في حال أردت ملف <strong>APK</strong> تقليدي، هذه البيئة لا تبني ملفات APK مباشرة، ويمكنك بعد نشر التطبيق تغليف الرابط عبر أداة <strong>PWABuilder</strong>.
                </div>
              </div>
            )}

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                {copiedUrl ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-500" />
                    <span>تم نسخ رابط التطبيق</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4 text-amber-500" />
                    <span>نسخ رابط التطبيق</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[44px] px-5 rounded-xl bg-amber-500 py-2 text-sm font-bold text-[#111113] hover:bg-amber-400 transition-colors cursor-pointer"
              >
                حسناً
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
