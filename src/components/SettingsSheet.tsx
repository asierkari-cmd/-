import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  DatabaseBackup,
  Download,
  ImagePlus,
  LogOut,
  Moon,
  Sun,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { LIMITS, type PermissionsMap } from '../types';
import { getLastBackupTimestamp, type RestoreSummary } from '../utils/backup';
import { compressLogoImage, isValidLogoDataUrl } from '../utils/imageCompress';
import {
  getNotificationPermission,
  requestMobileNotificationPermission,
  triggerMobileNotification,
  type NotificationPermissionState,
} from '../utils/notifications';
import { BottomSheet } from './BottomSheet';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  displayName: string;
  email: string;
  roleLabel?: string;
  permissions?: PermissionsMap;
  workspaceName: string;
  isWorkspaceOwner: boolean;
  onUpdateWorkspaceName: (name: string) => Promise<void>;
  logoDataUrl: string;
  onUpdateLogo: (logoDataUrl: string) => Promise<void>;
  currency: string;
  onUpdateCurrency: (currency: string) => Promise<void>;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onLogout: () => Promise<void>;
  ordersCount: number;
  subscriptionsCount: number;
  ledgerCount: number;
  remindersCount: number;
  canRestoreAny: boolean;
  onExportBackup: () => string;
  onRestoreBackup: (file: File) => Promise<RestoreSummary>;
}

const CURRENCIES = ['ج.م', 'ر.س', 'د.إ', 'د.ك', '$', '€'];

function formatBackupTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('ar-EG', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  onClose,
  displayName,
  email,
  roleLabel,
  permissions,
  workspaceName,
  isWorkspaceOwner,
  onUpdateWorkspaceName,
  logoDataUrl,
  onUpdateLogo,
  currency,
  onUpdateCurrency,
  darkMode,
  onToggleDarkMode,
  onLogout,
  ordersCount,
  subscriptionsCount,
  ledgerCount,
  remindersCount,
  canRestoreAny,
  onExportBackup,
  onRestoreBackup,
}) => {
  const [notifPerm, setNotifPerm] = useState<NotificationPermissionState>(() =>
    getNotificationPermission()
  );
  const [testing, setTesting] = useState(false);
  const [wsNameDraft, setWsNameDraft] = useState(workspaceName);
  const [savedWs, setSavedWs] = useState(false);

  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoStatus, setLogoStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [lastBackupIso, setLastBackupIso] = useState<string | null>(() =>
    getLastBackupTimestamp()
  );
  const [restoring, setRestoring] = useState(false);
  const [backupMessage, setBackupMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setWsNameDraft(workspaceName);
  }, [workspaceName]);

  const handleRequestPerm = async () => {
    const res = await requestMobileNotificationPermission();
    setNotifPerm(res);
  };

  const handleTestAlert = async () => {
    setTesting(true);
    if (notifPerm === 'default') {
      const res = await requestMobileNotificationPermission();
      setNotifPerm(res);
    }
    await triggerMobileNotification(
      'تنبيه تجريبي من مُنجز',
      'التنبيهات الصوتية وإشعارات الموبايل تعمل بنجاح.',
      'munjiz-test-alert'
    );
    window.setTimeout(() => setTesting(false), 800);
  };

  const handleSaveWsName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsNameDraft.trim()) return;
    await onUpdateWorkspaceName(wsNameDraft);
    setSavedWs(true);
    window.setTimeout(() => setSavedWs(false), 1500);
  };

  const handleLogoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingLogo(true);
    setLogoStatus(null);
    try {
      const compressed = await compressLogoImage(file);
      await onUpdateLogo(compressed.dataUrl);
      setLogoStatus({
        type: 'success',
        text: `تم تحديث شعار البرنامج بنجاح (${compressed.sizeKB} كيلوبايت).`,
      });
    } catch (err) {
      setLogoStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل الشعار.',
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    setUploadingLogo(true);
    setLogoStatus(null);
    try {
      await onUpdateLogo('');
      setLogoStatus({
        type: 'success',
        text: 'تمت استعادة الشعار الافتراضي للبرنامج.',
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleExport = () => {
    setBackupMessage(null);
    const iso = onExportBackup();
    setLastBackupIso(iso);
    setBackupMessage({
      type: 'success',
      text: 'تم تنزيل ملف النسخة الاحتياطية بنجاح على جهازك.',
    });
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setRestoring(true);
    setBackupMessage(null);
    try {
      const summary = await onRestoreBackup(file);
      const totalAdded =
        summary.orders + summary.subscriptions + summary.ledger + summary.calendar;
      setBackupMessage({
        type: 'success',
        text:
          totalAdded > 0
            ? `تمت استعادة ${totalAdded} عنصر (${summary.orders} أوامر شغل، ${summary.subscriptions} اشتراكات، ${summary.ledger} حسابات، ${summary.calendar} تذكيرات).`
            : 'كل البيانات الموجودة في الملف متوفرة بالفعل في مساحة العمل.',
      });
    } catch (err) {
      setBackupMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر قراءة ملف النسخة الاحتياطية.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const totalItems = ordersCount + subscriptionsCount + ledgerCount + remindersCount;
  const formattedLastBackup = formatBackupTime(lastBackupIso);
  const hasCustomLogo = Boolean(logoDataUrl && isValidLogoDataUrl(logoDataUrl));

  return (
    <BottomSheet open={open} onClose={onClose} title="الإعدادات والشعار والنسخ الاحتياطي">
      <div className="space-y-5">
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5] truncate">
              {displayName}
            </div>
            <div className="mt-0.5 text-xs font-mono-nums text-slate-500 dark:text-zinc-400 truncate" dir="ltr">
              {email}
            </div>
          </div>
          {roleLabel && (
            <span className="shrink-0 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-700 dark:text-amber-400">
              {roleLabel}
            </span>
          )}
        </div>

        {!isWorkspaceOwner && permissions && (
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-2.5">
            <div className="text-xs font-bold text-slate-900 dark:text-[#F4F4F5]">
              الأقسام المتزامنة والمحددة لحسابك
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {(
                [
                  { key: 'orders', label: 'أوامر الشغل' },
                  { key: 'subscriptions', label: 'الاشتراكات' },
                  { key: 'ledger', label: 'الحسابات' },
                  { key: 'calendar', label: 'النتيجة' },
                ] as const
              ).map((m) => {
                const lvl = permissions[m.key];
                return (
                  <div
                    key={m.key}
                    className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-100 dark:border-white/[0.06] px-2.5 py-2"
                  >
                    <span className="text-slate-600 dark:text-zinc-300">{m.label}</span>
                    <span
                      className={`font-bold ${
                        lvl === 'edit'
                          ? 'text-amber-600 dark:text-amber-400'
                          : lvl === 'view'
                          ? 'text-sky-600 dark:text-sky-400'
                          : 'text-slate-400 dark:text-zinc-600'
                      }`}
                    >
                      {lvl === 'edit' ? 'تعديل' : lvl === 'view' ? 'اطلاع' : 'مخفي'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Program Logo Management (Admin) */}
        {isWorkspaceOwner && (
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center gap-3">
              <div className="h-14 w-14 rounded-2xl bg-[#111113] border border-amber-500/35 flex items-center justify-center overflow-hidden p-1.5 shrink-0">
                {hasCustomLogo ? (
                  <img
                    src={logoDataUrl}
                    alt="شعار البرنامج"
                    className="h-full w-full object-contain rounded-xl"
                  />
                ) : (
                  <span className="text-sm font-black text-amber-500">مُنجز</span>
                )}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5]">
                  شعار البرنامج (اللوجو)
                </div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">
                  يظهر في شريط التطبيق وشاشة تسجيل الدخول لجميع المستخدمين
                </div>
              </div>
            </div>

            {logoStatus && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs font-medium ${
                  logoStatus.type === 'success'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                {logoStatus.text}
              </div>
            )}

            <input
              ref={logoInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleLogoSelected(e)}
              className="hidden"
            />

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={uploadingLogo}
                onClick={() => logoInputRef.current?.click()}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-[#111113] hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <ImagePlus className="h-4 w-4 shrink-0" />
                <span>
                  {uploadingLogo
                    ? 'جاري المعالجة...'
                    : hasCustomLogo
                    ? 'تغيير الشعار'
                    : 'إضافة شعار للبرنامج'}
                </span>
              </button>

              {hasCustomLogo && (
                <button
                  type="button"
                  disabled={uploadingLogo}
                  onClick={() => void handleRemoveLogo()}
                  aria-label="إزالة الشعار"
                  className="min-h-[44px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>إزالة</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Backup & Restore */}
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <DatabaseBackup className="h-4 w-4 text-amber-500 shrink-0" />
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5]">
                  النسخة الاحتياطية
                </div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">
                  احفظ نسخة من كل بياناتك ({totalItems} سجل) أو استعدها في أي وقت
                </div>
              </div>
            </div>
          </div>

          {formattedLastBackup && (
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 bg-slate-50 dark:bg-[#111113] rounded-xl px-3 py-2">
              آخر نسخة محفوظة: <span className="font-semibold text-amber-600 dark:text-amber-400">{formattedLastBackup}</span>
            </div>
          )}

          {backupMessage && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-medium flex items-start gap-2 ${
                backupMessage.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {backupMessage.type === 'success' && (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <span>{backupMessage.text}</span>
            </div>
          )}

          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleRestoreFile(e)}
            className="hidden"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-[#111113] hover:bg-amber-400 transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>تصدير نسخة احتياطية</span>
            </button>

            {canRestoreAny && (
              <button
                type="button"
                disabled={restoring}
                onClick={() => restoreInputRef.current?.click()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-white/[0.04] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Upload className="h-4 w-4 text-amber-500 shrink-0" />
                <span>{restoring ? 'جاري الاستعادة...' : 'استعادة من ملف'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile App Install shortcut */}
        <PWAInstallButton />

        {isWorkspaceOwner && (
          <>
            <form onSubmit={handleSaveWsName} className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                اسم مساحة العمل الخاصة بك
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={wsNameDraft}
                  onChange={(e) => setWsNameDraft(e.target.value)}
                  maxLength={LIMITS.DISPLAY_NAME_MAX}
                  className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
                <button
                  type="submit"
                  className="min-h-[42px] px-4 rounded-xl bg-amber-500 text-xs font-bold text-[#111113] hover:bg-amber-400 transition-colors cursor-pointer"
                >
                  {savedWs ? 'تم الحفظ' : 'حفظ'}
                </button>
              </div>
            </form>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-2">
                العملة المستخدمة في الحسابات وأوامر الشغل
              </label>
              <div className="grid grid-cols-3 gap-2">
                {CURRENCIES.map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => void onUpdateCurrency(cur)}
                    className={`min-h-[42px] rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                      currency === cur
                        ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-400'
                        : 'border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111113] text-slate-700 dark:text-zinc-300'
                    }`}
                  >
                    {cur}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Bell className="h-4 w-4 text-amber-500" />
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5]">
                  إشعارات الموبايل
                </div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">
                  {notifPerm === 'granted'
                    ? 'مفعّلة وجاهزة لإرسال التنبيهات'
                    : notifPerm === 'denied'
                    ? 'محظورة من إعدادات المتصفح'
                    : notifPerm === 'unsupported'
                    ? 'المتصفح لا يدعم إشعارات الخلفية'
                    : 'غير مفعّلة بعد'}
                </div>
              </div>
            </div>
            {notifPerm === 'default' && (
              <button
                type="button"
                onClick={() => void handleRequestPerm()}
                className="min-h-[38px] rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-[#111113] hover:bg-amber-400 cursor-pointer"
              >
                تفعيل
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleTestAlert()}
            disabled={testing}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <Volume2 className="h-4 w-4 text-amber-500" />
            <span>{testing ? 'تم إرسال التنبيه التجريبي' : 'اختبار صوت وإشعار التنبيه'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleDarkMode}
          className="w-full min-h-[48px] flex items-center justify-between rounded-2xl border border-slate-200 dark:border-white/[0.08] px-4 py-3 text-sm font-semibold text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            {darkMode ? (
              <Sun className="h-4 w-4 text-amber-500" />
            ) : (
              <Moon className="h-4 w-4 text-slate-600" />
            )}
            <span>{darkMode ? 'التبديل للوضع النهاري' : 'التبديل للوضع الليلي'}</span>
          </span>
          <span className="text-xs text-slate-500 dark:text-zinc-400">
            {darkMode ? 'داكن' : 'فاتح'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            void onLogout();
          }}
          className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/30 text-sm font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </BottomSheet>
  );
};
