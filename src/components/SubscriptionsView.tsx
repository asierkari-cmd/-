import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { commitOfflineSafeWrite, db, OperationType } from '../firebase';
import { LIMITS, type PaymentStatus, type SubscriptionItem } from '../types';
import {
  formatArabicDate,
  formatArabicDateTime,
  getDefaultEndDateTimeString,
  getSubscriptionRemainingText,
  getTodayDateString,
} from '../utils/dates';
import {
  getNotificationPermission,
  requestMobileNotificationPermission,
  type NotificationPermissionState,
} from '../utils/notifications';
import { BottomSheet } from './BottomSheet';

interface SubscriptionsViewProps {
  workspaceId: string;
  uid: string;
  canEdit: boolean;
  subscriptions: SubscriptionItem[];
  loading: boolean;
}

type SubFilter = 'all' | 'active' | 'soon' | 'expired';
type PaymentFilter = 'all' | PaymentStatus;

function getSubPaymentStatus(sub: SubscriptionItem): PaymentStatus {
  return sub.paymentStatus ?? 'paid';
}

const LEAD_OPTIONS = [
  { minutes: 0, label: 'في نفس موعد الانتهاء' },
  { minutes: 60, label: 'قبل الانتهاء بساعة' },
  { minutes: 360, label: 'قبل الانتهاء بـ 6 ساعات' },
  { minutes: 1440, label: 'قبل الانتهاء بيوم' },
  { minutes: 4320, label: 'قبل الانتهاء بـ 3 أيام' },
];

export const SubscriptionsView: React.FC<SubscriptionsViewProps> = ({
  workspaceId,
  uid,
  canEdit,
  subscriptions,
  loading,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [filter, setFilter] = useState<SubFilter>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<NotificationPermissionState>(() =>
    getNotificationPermission()
  );

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<SubscriptionItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [startDate, setStartDate] = useState(getTodayDateString());
  const [endDateTime, setEndDateTime] = useState(getDefaultEndDateTimeString(30));
  const [alertLeadMinutes, setAlertLeadMinutes] = useState(1440);
  const [alertEnabled, setAlertEnabled] = useState(true);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('paid');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const enriched = useMemo(() => {
    return subscriptions.map((sub) => ({
      sub,
      status: getSubscriptionRemainingText(sub.endDateTime, nowMs),
    }));
  }, [subscriptions, nowMs]);

  const stats = useMemo(() => {
    const active = enriched.filter((x) => !x.status.isExpired).length;
    const soon = enriched.filter((x) => !x.status.isExpired && x.status.isUrgent).length;
    const expired = enriched.filter((x) => x.status.isExpired).length;
    const paidCount = subscriptions.filter((s) => getSubPaymentStatus(s) === 'paid').length;
    const deferredCount = subscriptions.filter((s) => getSubPaymentStatus(s) === 'deferred').length;
    return { active, soon, expired, paidCount, deferredCount };
  }, [enriched, subscriptions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ sub, status }) => {
      if (filter === 'active' && status.isExpired) return false;
      if (filter === 'soon' && (status.isExpired || !status.isUrgent)) return false;
      if (filter === 'expired' && !status.isExpired) return false;
      if (paymentFilter !== 'all' && getSubPaymentStatus(sub) !== paymentFilter) return false;
      if (!q) return true;
      return (
        sub.name.toLowerCase().includes(q) ||
        sub.code.toLowerCase().includes(q) ||
        sub.notes.toLowerCase().includes(q)
      );
    });
  }, [enriched, filter, paymentFilter, search]);

  const openNewSheet = () => {
    if (!canEdit) return;
    setFormError(null);
    setEditing(null);
    setName('');
    setCode('');
    setStartDate(getTodayDateString());
    setEndDateTime(getDefaultEndDateTimeString(30));
    setAlertLeadMinutes(1440);
    setAlertEnabled(true);
    setPaymentStatus('paid');
    setNotes('');
    setSheetOpen(true);
  };

  const openEditSheet = (sub: SubscriptionItem) => {
    if (!canEdit) return;
    setFormError(null);
    setEditing(sub);
    setName(sub.name);
    setCode(sub.code);
    setStartDate(sub.startDate);
    setEndDateTime(sub.endDateTime);
    setAlertLeadMinutes(sub.alertLeadMinutes);
    setAlertEnabled(sub.alertEnabled);
    setPaymentStatus(getSubPaymentStatus(sub));
    setNotes(sub.notes);
    setSheetOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanName = name.trim().slice(0, LIMITS.TITLE_MAX);
    const cleanCode = code.trim().slice(0, LIMITS.SUB_CODE_MAX);
    const cleanNotes = notes.trim().slice(0, LIMITS.NOTES_MAX);
    const cleanLead = Math.max(0, Math.min(LIMITS.MAX_LEAD_MINUTES, Number(alertLeadMinutes) || 0));

    if (!cleanName) {
      setFormError('يرجى إدخال اسم الاشتراك أو الخدمة.');
      return;
    }
    if (!cleanCode) {
      setFormError('يرجى إدخال رقم الكود.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      setFormError('تاريخ البداية غير صحيح.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(endDateTime)) {
      setFormError('تاريخ ووقت الانتهاء غير صحيح.');
      return;
    }

    setSaving(true);
    setFormError(null);
    const basePath = `workspaces/${workspaceId}/subscriptions`;

    try {
      if (alertEnabled && notifPerm === 'default') {
        void requestMobileNotificationPermission().then((perm) => setNotifPerm(perm));
      }

      if (editing) {
        const scheduleChanged =
          editing.endDateTime !== endDateTime || editing.alertLeadMinutes !== cleanLead;
        await commitOfflineSafeWrite(
          updateDoc(doc(db, 'workspaces', workspaceId, 'subscriptions', editing.id), {
            name: cleanName,
            code: cleanCode,
            startDate,
            endDateTime,
            alertLeadMinutes: cleanLead,
            alertEnabled,
            alertNotified: scheduleChanged ? false : editing.alertNotified,
            paymentStatus,
            notes: cleanNotes,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          `${basePath}/${editing.id}`
        );
      } else {
        const docRef = doc(collection(db, 'workspaces', workspaceId, 'subscriptions'));
        await commitOfflineSafeWrite(
          setDoc(docRef, {
            workspaceId,
            ownerId: uid,
            name: cleanName,
            code: cleanCode,
            startDate,
            endDateTime,
            alertLeadMinutes: cleanLead,
            alertEnabled,
            alertNotified: false,
            paymentStatus,
            notes: cleanNotes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
          OperationType.CREATE,
          basePath
        );
      }
      setSheetOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAlert = async (sub: SubscriptionItem) => {
    if (!canEdit) return;
    const nextEnabled = !sub.alertEnabled;
    if (nextEnabled && notifPerm === 'default') {
      const perm = await requestMobileNotificationPermission();
      setNotifPerm(perm);
    }
    const path = `workspaces/${workspaceId}/subscriptions/${sub.id}`;
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'subscriptions', sub.id), {
        alertEnabled: nextEnabled,
        alertNotified: nextEnabled ? false : sub.alertNotified,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
  };

  const handleTogglePaymentStatus = async (sub: SubscriptionItem) => {
    if (!canEdit) return;
    const nextPaymentStatus: PaymentStatus =
      getSubPaymentStatus(sub) === 'paid' ? 'deferred' : 'paid';
    const path = `workspaces/${workspaceId}/subscriptions/${sub.id}`;
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'subscriptions', sub.id), {
        paymentStatus: nextPaymentStatus,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
  };

  const handleDelete = async (subId: string) => {
    if (!canEdit) return;
    const path = `workspaces/${workspaceId}/subscriptions/${subId}`;
    await commitOfflineSafeWrite(
      deleteDoc(doc(db, 'workspaces', workspaceId, 'subscriptions', subId)),
      OperationType.DELETE,
      path
    );
  };

  const handleCopyCode = async (id: string, codeValue: string) => {
    try {
      await navigator.clipboard.writeText(codeValue);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleEnableNotifications = async () => {
    const perm = await requestMobileNotificationPermission();
    setNotifPerm(perm);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-amber-600 dark:text-amber-500">
            02. الأكواد والتنبيهات
          </span>
          <h2 className="text-2xl sm:text-[1.75rem] font-black text-slate-900 dark:text-[#F4F4F5] mt-1">
            الاشتراكات والأكواد
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
            احفظ كود الاشتراك وموعد البداية والانتهاء مع تنبيه تلقائي على الموبايل
          </p>
        </div>
        {canEdit ? (
          <button
            type="button"
            onClick={openNewSheet}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4.5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>إضافة اشتراك</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
            <Eye className="h-4 w-4" />
            <span>صلاحية اطلاع فقط</span>
          </span>
        )}
      </div>

      {notifPerm === 'default' && (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.04] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Bell className="h-5 w-5 text-amber-500 shrink-0" />
            <div className="text-sm text-slate-800 dark:text-zinc-200">
              فعّل إشعارات الموبايل ليصلك تنبيه فوري عند اقتراب انتهاء أي اشتراك.
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleEnableNotifications()}
            className="min-h-[40px] rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-[#111113] hover:bg-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            تفعيل التنبيهات
          </button>
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">اشتراكات نشطة</div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono-nums text-emerald-600 dark:text-emerald-400">
            {stats.active}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
            مدفوع {stats.paidCount} · آجل {stats.deferredCount}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">تنتهي قريباً</div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono-nums text-amber-600 dark:text-amber-400">
            {stats.soon}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">منتهية</div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono-nums text-rose-600 dark:text-rose-400">
            {stats.expired}
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-zinc-500" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم الاشتراك أو رقم الكود..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] pr-10 pl-4 text-sm text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#1C1C1F] border border-transparent dark:border-white/[0.08] overflow-x-auto">
            {(
              [
                { key: 'all', label: 'الكل' },
                { key: 'active', label: 'نشط' },
                { key: 'soon', label: 'ينتهي قريباً' },
                { key: 'expired', label: 'منتهي' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab.key
                    ? 'bg-amber-500 text-[#111113] font-bold shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400 ml-1">
            حالة الدفع:
          </span>
          {(
            [
              { key: 'all', label: 'الكل' },
              { key: 'paid', label: 'مدفوع' },
              { key: 'deferred', label: 'آجل' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setPaymentFilter(tab.key)}
              className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                paymentFilter === tab.key
                  ? tab.key === 'paid'
                    ? 'bg-emerald-500 text-[#111113] font-bold'
                    : tab.key === 'deferred'
                    ? 'bg-amber-500 text-[#111113] font-bold'
                    : 'bg-slate-800 dark:bg-zinc-200 text-white dark:text-[#111113] font-bold'
                  : 'bg-slate-200/70 dark:bg-[#1C1C1F] border border-transparent dark:border-white/[0.08] text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-28 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.01] p-12 text-center flex flex-col items-center justify-center gap-3">
          <div className="h-14 w-14 rounded-full bg-slate-100 dark:bg-white/[0.04] flex items-center justify-center">
            <KeyRound className="h-6 w-6 text-slate-400 dark:text-zinc-500" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-[#F4F4F5]">
            لا توجد اشتراكات مسجلة
          </h3>
          <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-sm">
            {canEdit
              ? 'أضف اشتراكاً برقم الكود ومواعيد البداية والانتهاء ليقوم التطبيق بتنبيهك في الموعد.'
              : 'لا توجد اشتراكات متاحة للعرض حالياً.'}
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={openNewSheet}
              className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة اشتراك</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map(({ sub, status }) => {
            const leadText =
              LEAD_OPTIONS.find((opt) => opt.minutes === sub.alertLeadMinutes)?.label ??
              'في موعد الانتهاء';
            return (
              <div
                key={sub.id}
                className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-5 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-zinc-400">
                      <span>بدأ {formatArabicDate(sub.startDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span>ينتهي {formatArabicDateTime(sub.endDateTime)}</span>
                    </div>
                    <span
                      className={`font-semibold ${
                        status.isExpired
                          ? 'text-rose-600 dark:text-rose-400'
                          : status.isUrgent
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {status.label}
                    </span>
                  </div>

                  <h3 className="mt-2 text-base font-bold text-slate-900 dark:text-[#F4F4F5]">
                    {sub.name}
                  </h3>

                  <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-200 dark:border-white/[0.08] px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400">رقم الكود</div>
                      <div
                        dir="ltr"
                        className="text-sm font-mono-nums font-bold text-slate-900 dark:text-[#F4F4F5] truncate text-right"
                      >
                        {sub.code}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(sub.id, sub.code)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold text-amber-600 dark:text-amber-500 hover:bg-amber-500/10 transition-colors shrink-0 cursor-pointer"
                    >
                      {copiedId === sub.id ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>
                  </div>

                  {sub.notes && (
                    <p className="mt-2 text-sm text-slate-500 dark:text-zinc-400 line-clamp-2">
                      {sub.notes}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => void handleToggleAlert(sub)}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                        canEdit ? 'cursor-pointer' : 'cursor-default opacity-80'
                      } ${
                        sub.alertEnabled
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                          : 'bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-zinc-400'
                      }`}
                    >
                      {sub.alertEnabled ? (
                        <>
                          <Bell className="h-3.5 w-3.5" />
                          <span>{leadText}</span>
                        </>
                      ) : (
                        <>
                          <BellOff className="h-3.5 w-3.5" />
                          <span>التنبيه متوقف</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => void handleTogglePaymentStatus(sub)}
                      className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition-colors ${
                        canEdit ? 'cursor-pointer' : 'cursor-default opacity-85'
                      } ${
                        getSubPaymentStatus(sub) === 'paid'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-400 hover:bg-rose-500/25'
                      }`}
                    >
                      {getSubPaymentStatus(sub) === 'paid' ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>مدفوع</span>
                        </>
                      ) : (
                        <>
                          <Clock className="h-3.5 w-3.5" />
                          <span>آجل</span>
                        </>
                      )}
                    </button>
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditSheet(sub)}
                        aria-label="تعديل الاشتراك"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(sub.id)}
                        aria-label="حذف الاشتراك"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editing ? 'تعديل الاشتراك' : 'إضافة اشتراك برقم كود'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 text-sm text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              اسم الاشتراك أو الخدمة *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={LIMITS.TITLE_MAX}
              required
              placeholder="مثال: اشتراك الإنترنت، باقة الصيانة، عضوية..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              رقم الكود *
            </label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={LIMITS.SUB_CODE_MAX}
              required
              dir="ltr"
              placeholder="مثال: SUB-948210"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                تاريخ البداية
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                موعد ووقت الانتهاء
              </label>
              <input
                type="datetime-local"
                value={endDateTime}
                onChange={(e) => setEndDateTime(e.target.value)}
                required
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              توقيت التنبيه على الموبايل
            </label>
            <select
              value={alertLeadMinutes}
              onChange={(e) => setAlertLeadMinutes(Number(e.target.value))}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            >
              {LEAD_OPTIONS.map((opt) => (
                <option key={opt.minutes} value={opt.minutes}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              حالة الدفع
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPaymentStatus('paid')}
                className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  paymentStatus === 'paid'
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] text-slate-600 dark:text-zinc-400'
                }`}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>مدفوع</span>
              </button>
              <button
                type="button"
                onClick={() => setPaymentStatus('deferred')}
                className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  paymentStatus === 'deferred'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-400'
                    : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] text-slate-600 dark:text-zinc-400'
                }`}
              >
                <Clock className="h-4 w-4" />
                <span>آجل</span>
              </button>
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] p-3 cursor-pointer">
            <span className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
              تفعيل التنبيه الصوتي وإشعار الموبايل
            </span>
            <input
              type="checkbox"
              checked={alertEnabled}
              onChange={(e) => setAlertEnabled(e.target.checked)}
              className="h-5 w-5 accent-amber-500 rounded cursor-pointer"
            />
          </label>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              ملاحظات إضافية
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={LIMITS.NOTES_MAX}
              placeholder="أي تفاصيل حول التجديد أو الحساب..."
              className="w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[48px] rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'إضافة الاشتراك'}
            </button>
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              className="min-h-[48px] px-5 rounded-xl border border-slate-200 dark:border-white/[0.08] text-sm font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      </BottomSheet>
    </div>
  );
};
