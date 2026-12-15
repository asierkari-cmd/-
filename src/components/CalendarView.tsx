import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Eye,
  Pencil,
  Plus,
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
import { LIMITS, type CalendarReminder } from '../types';
import {
  ARABIC_WEEKDAYS_SHORT,
  buildMonthGrid,
  formatArabicDate,
  getTodayDateString,
} from '../utils/dates';
import {
  getNotificationPermission,
  requestMobileNotificationPermission,
} from '../utils/notifications';
import { BottomSheet } from './BottomSheet';

interface CalendarViewProps {
  workspaceId: string;
  uid: string;
  canEdit: boolean;
  reminders: CalendarReminder[];
  loading: boolean;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  workspaceId,
  uid,
  canEdit,
  reminders,
  loading,
}) => {
  const todayStr = getTodayDateString();
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [viewYear, setViewYear] = useState(() => Number(todayStr.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(todayStr.slice(5, 7)) - 1);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<CalendarReminder | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [targetDate, setTargetDate] = useState(todayStr);
  const [targetTime, setTargetTime] = useState('09:00');
  const [alertEnabled, setAlertEnabled] = useState(true);

  const monthCells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const monthLabel = useMemo(() => {
    return new Intl.DateTimeFormat('ar-EG', {
      month: 'long',
      year: 'numeric',
    }).format(new Date(viewYear, viewMonth, 1));
  }, [viewYear, viewMonth]);

  const remindersByDate = useMemo(() => {
    const map = new Map<string, CalendarReminder[]>();
    for (const r of reminders) {
      const list = map.get(r.targetDate) ?? [];
      list.push(r);
      map.set(r.targetDate, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.targetTime.localeCompare(b.targetTime));
    }
    return map;
  }, [reminders]);

  const selectedDayReminders = useMemo(
    () => remindersByDate.get(selectedDate) ?? [],
    [remindersByDate, selectedDate]
  );

  const upcomingReminders = useMemo(() => {
    return reminders
      .filter((r) => !r.completed && r.targetDate >= todayStr)
      .sort((a, b) =>
        `${a.targetDate}T${a.targetTime}`.localeCompare(`${b.targetDate}T${b.targetTime}`)
      )
      .slice(0, 6);
  }, [reminders, todayStr]);

  const goToPrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const jumpToToday = () => {
    const t = getTodayDateString();
    setSelectedDate(t);
    setViewYear(Number(t.slice(0, 4)));
    setViewMonth(Number(t.slice(5, 7)) - 1);
  };

  const openNewSheet = (dateForReminder = selectedDate) => {
    if (!canEdit) return;
    setFormError(null);
    setEditing(null);
    setTitle('');
    setDetails('');
    setTargetDate(dateForReminder);
    setTargetTime('09:00');
    setAlertEnabled(true);
    setSheetOpen(true);
  };

  const openEditSheet = (rem: CalendarReminder) => {
    if (!canEdit) return;
    setFormError(null);
    setEditing(rem);
    setTitle(rem.title);
    setDetails(rem.details);
    setTargetDate(rem.targetDate);
    setTargetTime(rem.targetTime);
    setAlertEnabled(rem.alertEnabled);
    setSheetOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanTitle = title.trim().slice(0, LIMITS.TITLE_MAX);
    const cleanDetails = details.trim().slice(0, LIMITS.DETAILS_MAX);

    if (!cleanTitle) {
      setFormError('يرجى إدخال عنوان التذكير.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      setFormError('التاريخ غير صحيح.');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(targetTime)) {
      setFormError('الوقت غير صحيح.');
      return;
    }

    setSaving(true);
    setFormError(null);
    const basePath = `workspaces/${workspaceId}/calendarReminders`;

    try {
      if (alertEnabled && getNotificationPermission() === 'default') {
        void requestMobileNotificationPermission();
      }

      if (editing) {
        const scheduleChanged =
          editing.targetDate !== targetDate || editing.targetTime !== targetTime;
        await commitOfflineSafeWrite(
          updateDoc(doc(db, 'workspaces', workspaceId, 'calendarReminders', editing.id), {
            title: cleanTitle,
            details: cleanDetails,
            targetDate,
            targetTime,
            alertEnabled,
            alertNotified: scheduleChanged ? false : editing.alertNotified,
            completed: editing.completed,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          `${basePath}/${editing.id}`
        );
      } else {
        const docRef = doc(collection(db, 'workspaces', workspaceId, 'calendarReminders'));
        await commitOfflineSafeWrite(
          setDoc(docRef, {
            workspaceId,
            ownerId: uid,
            title: cleanTitle,
            details: cleanDetails,
            targetDate,
            targetTime,
            alertEnabled,
            alertNotified: false,
            completed: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
          OperationType.CREATE,
          basePath
        );
      }
      setSelectedDate(targetDate);
      setViewYear(Number(targetDate.slice(0, 4)));
      setViewMonth(Number(targetDate.slice(5, 7)) - 1);
      setSheetOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleComplete = async (rem: CalendarReminder) => {
    if (!canEdit) return;
    const path = `workspaces/${workspaceId}/calendarReminders/${rem.id}`;
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'calendarReminders', rem.id), {
        completed: !rem.completed,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
  };

  const handleDelete = async (remId: string) => {
    if (!canEdit) return;
    const path = `workspaces/${workspaceId}/calendarReminders/${remId}`;
    await commitOfflineSafeWrite(
      deleteDoc(doc(db, 'workspaces', workspaceId, 'calendarReminders', remId)),
      OperationType.DELETE,
      path
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-amber-600 dark:text-amber-500">
            04. الجدول والتنبيهات
          </span>
          <h2 className="text-2xl sm:text-[1.75rem] font-black text-slate-900 dark:text-[#F4F4F5] mt-1">
            النتيجة والتنبيهات اليومية
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
            اختر أي يوم وأضف تفاصيله ليذكرك التطبيق فور حلول موعده
          </p>
        </div>
        {canEdit ? (
          <button
            type="button"
            onClick={() => openNewSheet(selectedDate)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4.5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>إضافة تفاصيل لليوم</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
            <Eye className="h-4 w-4" />
            <span>صلاحية اطلاع فقط</span>
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-[#F4F4F5]">
              {monthLabel}
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={jumpToToday}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.08] text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={goToPrevMonth}
                aria-label="الشهر السابق"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={goToNextMonth}
                aria-label="الشهر التالي"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 mb-2 text-center">
            {ARABIC_WEEKDAYS_SHORT.map((day) => (
              <div
                key={day}
                className="py-1.5 text-xs font-semibold text-slate-500 dark:text-zinc-400"
              >
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {monthCells.map((cell) => {
              const dayItems = remindersByDate.get(cell.dateStr) ?? [];
              const hasActive = dayItems.some((d) => !d.completed);
              const isSelected = cell.dateStr === selectedDate;
              const isToday = cell.dateStr === todayStr;

              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => setSelectedDate(cell.dateStr)}
                  className={`relative min-h-[46px] sm:min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-sm font-mono-nums transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500 text-[#111113] font-bold'
                      : isToday
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 font-bold border border-amber-500/30'
                      : cell.inCurrentMonth
                      ? 'text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                      : 'text-slate-400 dark:text-zinc-600 hover:bg-slate-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <span>{cell.dayNumber}</span>
                  {dayItems.length > 0 && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isSelected
                          ? 'bg-[#111113]'
                          : hasActive
                          ? 'bg-amber-500'
                          : 'bg-slate-400 dark:bg-zinc-500'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.08]">
              <div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">تفاصيل يوم</div>
                <h3 className="text-base font-bold text-slate-900 dark:text-[#F4F4F5]">
                  {formatArabicDate(selectedDate)}
                </h3>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openNewSheet(selectedDate)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-500/25 transition-colors cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>أضف لليوم</span>
                </button>
              )}
            </div>

            {loading ? (
              <div className="py-6 space-y-2.5">
                <div className="h-14 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
                <div className="h-14 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
              </div>
            ) : selectedDayReminders.length === 0 ? (
              <div className="py-8 text-center flex flex-col items-center gap-2">
                <div className="h-12 w-12 rounded-full bg-slate-100 dark:bg-white/[0.04] flex items-center justify-center">
                  <CalendarDays className="h-5 w-5 text-slate-400 dark:text-zinc-500" />
                </div>
                <p className="text-sm text-slate-500 dark:text-zinc-400">
                  لا توجد تفاصيل مسجلة لهذا اليوم بعد.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/[0.08]">
                {selectedDayReminders.map((rem) => (
                  <div key={rem.id} className="py-3.5 first:pt-3 last:pb-1 flex items-start gap-3">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => void handleToggleComplete(rem)}
                      aria-label={rem.completed ? 'تحديد كغير مكتمل' : 'تحديد كمكتمل'}
                      className={`min-h-[40px] min-w-[40px] -mr-2 flex items-center justify-center rounded-xl text-amber-600 dark:text-amber-400 shrink-0 ${
                        canEdit ? 'hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      {rem.completed ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Circle className="h-5 w-5 text-slate-400 dark:text-zinc-500" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                        <span className="font-mono-nums font-semibold text-amber-600 dark:text-amber-400">
                          {rem.targetTime}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          {rem.alertEnabled ? (
                            <>
                              <Bell className="h-3 w-3" />
                              <span>تنبيه مفعل</span>
                            </>
                          ) : (
                            <>
                              <BellOff className="h-3 w-3" />
                              <span>بدون تنبيه</span>
                            </>
                          )}
                        </span>
                      </div>

                      <h4
                        className={`mt-1 text-sm font-bold ${
                          rem.completed
                            ? 'line-through text-slate-400 dark:text-zinc-500'
                            : 'text-slate-900 dark:text-[#F4F4F5]'
                        }`}
                      >
                        {rem.title}
                      </h4>

                      {rem.details && (
                        <p className="mt-1 text-xs text-slate-600 dark:text-zinc-300 leading-relaxed whitespace-pre-line">
                          {rem.details}
                        </p>
                      )}
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditSheet(rem)}
                          aria-label="تعديل التذكير"
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(rem.id)}
                          aria-label="حذف التذكير"
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4 sm:p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5] mb-3">
              التنبيهات القادمة
            </h3>
            {upcomingReminders.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                لا توجد تنبيهات قادمة مجدولة حالياً.
              </p>
            ) : (
              <div className="space-y-2.5">
                {upcomingReminders.map((rem) => (
                  <button
                    key={rem.id}
                    type="button"
                    onClick={() => {
                      setSelectedDate(rem.targetDate);
                      setViewYear(Number(rem.targetDate.slice(0, 4)));
                      setViewMonth(Number(rem.targetDate.slice(5, 7)) - 1);
                    }}
                    className="w-full text-right rounded-xl border border-slate-100 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#111113] px-3.5 py-2.5 hover:border-amber-500/40 dark:hover:border-amber-500/40 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-zinc-400">
                      <span>{formatArabicDate(rem.targetDate)}</span>
                      <span className="font-mono-nums font-semibold text-amber-600 dark:text-amber-400">
                        {rem.targetTime}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-[#F4F4F5] truncate">
                      {rem.title}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editing ? 'تعديل تفاصيل اليوم' : 'إضافة تفاصيل وتنبيه لليوم'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 text-sm text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              عنوان التذكير أو الموعد *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={LIMITS.TITLE_MAX}
              placeholder="مثال: موعد تسليم شغل، تجديد عقد، مقابلة..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                التاريخ
              </label>
              <input
                type="date"
                required
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                وقت التنبيه
              </label>
              <input
                type="time"
                required
                value={targetTime}
                onChange={(e) => setTargetTime(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              تفاصيل اليوم والملاحظات
            </label>
            <textarea
              rows={4}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={LIMITS.DETAILS_MAX}
              placeholder="اكتب كل التفاصيل التي تريد تذكرها عندما يأتي هذا اليوم..."
              className="w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-3 cursor-pointer">
            <span className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
              إطلاق تنبيه على الموبايل في الموعد
            </span>
            <input
              type="checkbox"
              checked={alertEnabled}
              onChange={(e) => setAlertEnabled(e.target.checked)}
              className="h-5 w-5 accent-amber-500 rounded cursor-pointer"
            />
          </label>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[48px] rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'حفظ الموعد والتنبيه'}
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
