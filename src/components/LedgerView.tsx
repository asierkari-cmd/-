import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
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
import { LIMITS, type LedgerEntry, type LedgerEntryType } from '../types';
import { formatArabicDate, getTodayDateString } from '../utils/dates';
import { BottomSheet } from './BottomSheet';

interface LedgerViewProps {
  workspaceId: string;
  uid: string;
  canEdit: boolean;
  currency: string;
  entries: LedgerEntry[];
  loading: boolean;
}

type LedgerFilter = 'all' | 'income' | 'expense' | 'deferred' | 'paid';

const TYPE_LABEL: Record<LedgerEntryType, string> = {
  income: 'وارد / تحصيل',
  expense: 'مصروف / سداد',
  debt: 'سلفة / حساب آجل',
};

const TYPE_COLOR: Record<LedgerEntryType, string> = {
  income: 'text-emerald-600 dark:text-emerald-400',
  expense: 'text-rose-600 dark:text-rose-400',
  debt: 'text-amber-600 dark:text-amber-400',
};

export const LedgerView: React.FC<LedgerViewProps> = ({
  workspaceId,
  uid,
  canEdit,
  currency,
  entries,
  loading,
}) => {
  const [filter, setFilter] = useState<LedgerFilter>('all');
  const [search, setSearch] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<LedgerEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [type, setType] = useState<LedgerEntryType>('expense');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [entryDate, setEntryDate] = useState(getTodayDateString());
  const [settled, setSettled] = useState(true);
  const [notes, setNotes] = useState('');

  const summary = useMemo(() => {
    let income = 0;
    let expense = 0;
    let deferred = 0;

    for (const item of entries) {
      if (item.type === 'income') {
        income += item.amount;
      } else if (item.type === 'expense') {
        expense += item.amount;
      }
      if (!item.settled) {
        deferred += item.amount;
      }
    }
    return {
      income,
      expense,
      net: income - expense,
      deferred,
    };
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((item) => {
      if (filter === 'deferred' && item.settled) return false;
      if (filter === 'paid' && !item.settled) return false;
      if ((filter === 'income' || filter === 'expense') && item.type !== filter) return false;
      if (!q) return true;
      return (
        item.reason.toLowerCase().includes(q) ||
        item.counterparty.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q)
      );
    });
  }, [entries, filter, search]);

  const openNewSheet = () => {
    if (!canEdit) return;
    setFormError(null);
    setEditing(null);
    setType('expense');
    setAmount('');
    setReason('');
    setCounterparty('');
    setEntryDate(getTodayDateString());
    setSettled(true);
    setNotes('');
    setSheetOpen(true);
  };

  const openEditSheet = (entry: LedgerEntry) => {
    if (!canEdit) return;
    setFormError(null);
    setEditing(entry);
    setType(entry.type);
    setAmount(String(entry.amount));
    setReason(entry.reason);
    setCounterparty(entry.counterparty);
    setEntryDate(entry.entryDate);
    setSettled(entry.settled);
    setNotes(entry.notes);
    setSheetOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const numAmount = Number(amount);
    const cleanReason = reason.trim().slice(0, LIMITS.REASON_MAX);
    const cleanCounterparty = counterparty.trim().slice(0, LIMITS.COUNTERPARTY_MAX);
    const cleanNotes = notes.trim().slice(0, LIMITS.NOTES_MAX);

    if (Number.isNaN(numAmount) || numAmount < 0 || numAmount > LIMITS.MAX_AMOUNT) {
      setFormError('يرجى إدخال مبلغ صحيح.');
      return;
    }
    if (!cleanReason) {
      setFormError('يرجى توضيح الحساب كان عن إيه.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
      setFormError('يرجى اختيار تاريخ صحيح.');
      return;
    }

    setSaving(true);
    setFormError(null);
    const basePath = `workspaces/${workspaceId}/ledgerEntries`;

    try {
      if (editing) {
        await commitOfflineSafeWrite(
          updateDoc(doc(db, 'workspaces', workspaceId, 'ledgerEntries', editing.id), {
            type,
            amount: numAmount,
            reason: cleanReason,
            counterparty: cleanCounterparty,
            entryDate,
            settled,
            notes: cleanNotes,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          `${basePath}/${editing.id}`
        );
      } else {
        const docRef = doc(collection(db, 'workspaces', workspaceId, 'ledgerEntries'));
        await commitOfflineSafeWrite(
          setDoc(docRef, {
            workspaceId,
            ownerId: uid,
            type,
            amount: numAmount,
            reason: cleanReason,
            counterparty: cleanCounterparty,
            entryDate,
            settled,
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

  const handleToggleSettled = async (entry: LedgerEntry) => {
    if (!canEdit) return;
    const path = `workspaces/${workspaceId}/ledgerEntries/${entry.id}`;
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'ledgerEntries', entry.id), {
        settled: !entry.settled,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
  };

  const handleDelete = async (entryId: string) => {
    if (!canEdit) return;
    const path = `workspaces/${workspaceId}/ledgerEntries/${entryId}`;
    await commitOfflineSafeWrite(
      deleteDoc(doc(db, 'workspaces', workspaceId, 'ledgerEntries', entryId)),
      OperationType.DELETE,
      path
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-amber-600 dark:text-amber-500">
            03. المفكرة المالية
          </span>
          <h2 className="text-2xl sm:text-[1.75rem] font-black text-slate-900 dark:text-[#F4F4F5] mt-1">
            مفكرة الحسابات
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
            سجل كل مبلغ مدفوع أو وارد واكتب تفاصيل الحساب كان عن إيه
          </p>
        </div>
        {canEdit ? (
          <button
            type="button"
            onClick={openNewSheet}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4.5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>تسجيل حساب</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
            <Eye className="h-4 w-4" />
            <span>صلاحية اطلاع فقط</span>
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-slate-500 dark:text-zinc-400">الوارد</div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono-nums text-emerald-600 dark:text-emerald-400 truncate">
            +{summary.income.toLocaleString('ar-EG')}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5">{currency}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-slate-500 dark:text-zinc-400">المصروف</div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono-nums text-rose-600 dark:text-rose-400 truncate">
            -{summary.expense.toLocaleString('ar-EG')}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5">{currency}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-slate-500 dark:text-zinc-400">الصافي</div>
          <div
            dir="ltr"
            className={`mt-2 text-lg sm:text-2xl font-bold font-mono-nums truncate text-right ${
              summary.net >= 0
                ? 'text-slate-900 dark:text-[#F4F4F5]'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {summary.net.toLocaleString('ar-EG')}
          </div>
          <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
            إجمالي الآجل: {summary.deferred.toLocaleString('ar-EG')} {currency}
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-zinc-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث عن سبب الحساب أو اسم الشخص..."
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] pr-10 pl-4 text-sm text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
          />
        </div>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#1C1C1F] border border-transparent dark:border-white/[0.08] overflow-x-auto">
          {(
            [
              { key: 'all', label: 'الكل' },
              { key: 'income', label: 'وارد' },
              { key: 'expense', label: 'مصروف' },
              { key: 'deferred', label: 'آجل' },
              { key: 'paid', label: 'مدفوع' },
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

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.01] p-12 text-center flex flex-col items-center justify-center gap-3">
          <div className="h-14 w-14 rounded-full bg-slate-100 dark:bg-white/[0.04] flex items-center justify-center">
            <BookOpen className="h-6 w-6 text-slate-400 dark:text-zinc-500" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-[#F4F4F5]">
            مفكرة الحسابات فارغة
          </h3>
          <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-sm">
            {canEdit
              ? 'دوّن حساباتك اليومية، واسم الطرف الآخر، وتفاصيل كل مبلغ كان عن إيه.'
              : 'لا توجد قيود حسابات متاحة للعرض حالياً.'}
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={openNewSheet}
              className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>تسجيل أول حساب</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map((entry) => (
            <div
              key={entry.id}
              className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-5 flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                    <span className={`font-semibold ${TYPE_COLOR[entry.type]}`}>
                      {TYPE_LABEL[entry.type]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatArabicDate(entry.entryDate)}</span>
                    {entry.counterparty && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate text-slate-700 dark:text-zinc-300">{entry.counterparty}</span>
                      </>
                    )}
                  </div>

                  <h3 className="mt-2 text-base font-bold text-slate-900 dark:text-[#F4F4F5] leading-snug">
                    {entry.reason}
                  </h3>

                  {entry.notes && (
                    <p className="mt-1.5 text-sm text-slate-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                      {entry.notes}
                    </p>
                  )}
                </div>

                <div className="text-left shrink-0">
                  <div
                    className={`flex items-center justify-end gap-1 text-lg font-bold font-mono-nums ${TYPE_COLOR[entry.type]}`}
                  >
                    {entry.type === 'income' ? (
                      <ArrowDownLeft className="h-4 w-4" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4" />
                    )}
                    <span>{entry.amount.toLocaleString('ar-EG')}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 dark:text-zinc-500 text-left">{currency}</div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => void handleToggleSettled(entry)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                    canEdit ? 'cursor-pointer' : 'cursor-default opacity-80'
                  } ${
                    entry.settled
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {entry.settled ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>مدفوع</span>
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5" />
                      <span>{canEdit ? 'آجل (اضغط لتحويله لمدفوع)' : 'آجل'}</span>
                    </>
                  )}
                </button>

                {canEdit && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditSheet(entry)}
                      aria-label="تعديل الحساب"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(entry.id)}
                      aria-label="حذف الحساب"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editing ? 'تعديل قيد الحساب' : 'تسجيل حساب في المفكرة'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 text-sm text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: 'expense', label: 'مصروف' },
                { key: 'income', label: 'وارد' },
                { key: 'debt', label: 'سلفة / آجل' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  setType(opt.key);
                  if (!editing && opt.key === 'debt') {
                    setSettled(false);
                  }
                }}
                className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                  type === opt.key
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-400 font-bold'
                    : 'border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111113] text-slate-600 dark:text-zinc-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                المبلغ ({currency}) *
              </label>
              <input
                type="number"
                min={0}
                max={LIMITS.MAX_AMOUNT}
                step="any"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                التاريخ
              </label>
              <input
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              الحساب كان عن إيه؟ *
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={LIMITS.REASON_MAX}
              placeholder="مثال: حساب توريد خامات، دفعة من العميل، صيانة..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              اسم الشخص أو الجهة
            </label>
            <input
              type="text"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              maxLength={LIMITS.COUNTERPARTY_MAX}
              placeholder="اختياري"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              حالة الدفع
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setSettled(true)}
                className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  settled
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] text-slate-600 dark:text-zinc-400'
                }`}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>مدفوع</span>
              </button>
              <button
                type="button"
                onClick={() => setSettled(false)}
                className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  !settled
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-400'
                    : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] text-slate-600 dark:text-zinc-400'
                }`}
              >
                <Clock className="h-4 w-4" />
                <span>آجل</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              تفاصيل أو ملاحظات أخرى
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={LIMITS.NOTES_MAX}
              placeholder="أضف رقم فاتورة أو أي ملاحظة..."
              className="w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[48px] rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'حفظ في المفكرة'}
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
