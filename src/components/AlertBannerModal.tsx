import React from 'react';
import { BellRing, CalendarDays, KeyRound, ShieldAlert, X } from 'lucide-react';
import type { ActiveAlert, TabKey } from '../types';

interface AlertBannerModalProps {
  alerts: ActiveAlert[];
  onDismiss: (id: string) => void;
  onNavigate: (tab: TabKey) => void;
}

export const AlertBannerModal: React.FC<AlertBannerModalProps> = ({
  alerts,
  onDismiss,
  onNavigate,
}) => {
  if (alerts.length === 0) return null;

  const current = alerts[0];
  const isSecurity = current.source === 'security';

  const targetTab: TabKey =
    current.source === 'security'
      ? 'members'
      : current.source === 'subscription'
      ? 'subscriptions'
      : 'calendar';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        className={`w-full max-w-md rounded-3xl border bg-white dark:bg-[#1C1C1F] p-6 shadow-2xl ${
          isSecurity ? 'border-rose-500/45' : 'border-amber-500/30'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-2xl shrink-0 ${
                isSecurity ? 'bg-rose-500 text-white' : 'bg-amber-500 text-[#111113]'
              }`}
            >
              {isSecurity ? <ShieldAlert className="h-5 w-5" /> : <BellRing className="h-5 w-5" />}
            </div>
            <div>
              <div
                className={`text-xs font-bold ${
                  isSecurity
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-amber-600 dark:text-amber-500'
                }`}
              >
                {current.source === 'security'
                  ? 'تنبيه أمني عاجل'
                  : current.source === 'subscription'
                  ? 'تنبيه موعد اشتراك'
                  : 'تنبيه من النتيجة اليومية'}
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F4F4F5]">
                {current.title}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(current.id)}
            aria-label="إغلاق التنبيه"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-3 text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
          {current.subtitle}
        </p>

        <div className="mt-3 flex items-center gap-2 rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-200 dark:border-white/[0.08] px-3.5 py-2.5 text-xs font-mono-nums font-semibold text-slate-700 dark:text-zinc-200">
          {isSecurity ? (
            <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0" />
          ) : current.source === 'subscription' ? (
            <KeyRound className="h-4 w-4 text-amber-500 shrink-0" />
          ) : (
            <CalendarDays className="h-4 w-4 text-amber-500 shrink-0" />
          )}
          <span className="truncate">{current.codeOrTime}</span>
        </div>

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              onNavigate(targetTab);
              onDismiss(current.id);
            }}
            className={`flex-1 min-h-[46px] rounded-xl text-sm font-bold transition-colors cursor-pointer ${
              isSecurity
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'bg-amber-500 text-[#111113] hover:bg-amber-400'
            }`}
          >
            {isSecurity ? 'مراجعة سجل الأمان' : 'عرض التفاصيل'}
          </button>
          <button
            type="button"
            onClick={() => onDismiss(current.id)}
            className="min-h-[46px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.08] text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            تم الاستلام
          </button>
        </div>
      </div>
    </div>
  );
};
