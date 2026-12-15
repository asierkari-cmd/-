import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Eye,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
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
import {
  LIMITS,
  type PaymentStatus,
  type WorkOrder,
  type WorkOrderPriority,
  type WorkOrderStatus,
} from '../types';
import { formatArabicDate, getTodayDateString } from '../utils/dates';
import { compressWorkOrderImage, estimateDataUrlKB } from '../utils/imageCompress';
import { BottomSheet } from './BottomSheet';

interface WorkOrdersViewProps {
  workspaceId: string;
  uid: string;
  canEdit: boolean;
  currency: string;
  orders: WorkOrder[];
  loading: boolean;
}

type FilterTab = 'all' | WorkOrderStatus;
type PaymentFilterTab = 'all' | PaymentStatus;

function getOrderPaymentStatus(order: WorkOrder): PaymentStatus {
  return order.paymentStatus ?? 'deferred';
}

const STATUS_LABEL: Record<WorkOrderStatus, string> = {
  new: 'جديد',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

const STATUS_COLOR: Record<WorkOrderStatus, string> = {
  new: 'text-sky-600 dark:text-sky-400',
  in_progress: 'text-amber-600 dark:text-amber-400',
  completed: 'text-emerald-600 dark:text-emerald-400',
  cancelled: 'text-slate-500 dark:text-zinc-500',
};

const PRIORITY_LABEL: Record<WorkOrderPriority, string> = {
  normal: 'عادي',
  important: 'مهم',
  urgent: 'عاجل',
};

const PRIORITY_COLOR: Record<WorkOrderPriority, string> = {
  normal: 'text-slate-600 dark:text-zinc-400',
  important: 'text-amber-600 dark:text-amber-400',
  urgent: 'text-rose-600 dark:text-rose-400',
};

function generateSuggestedCode(count: number): string {
  return `WO-${1001 + count}`;
}

export const WorkOrdersView: React.FC<WorkOrdersViewProps> = ({
  workspaceId,
  uid,
  canEdit,
  currency,
  orders,
  loading,
}) => {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilterTab>('all');
  const [search, setSearch] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<WorkOrder | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ src: string; title: string } | null>(null);

  const [orderCode, setOrderCode] = useState('');
  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [details, setDetails] = useState('');
  const [priority, setPriority] = useState<WorkOrderPriority>('normal');
  const [dueDate, setDueDate] = useState(getTodayDateString());
  const [estimatedAmount, setEstimatedAmount] = useState('0');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('deferred');
  const [thumbnailDataUrl, setThumbnailDataUrl] = useState('');
  const [compressingImage, setCompressingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stats = useMemo(() => {
    const total = orders.length;
    const active = orders.filter((o) => o.status === 'new' || o.status === 'in_progress').length;
    const completed = orders.filter((o) => o.status === 'completed').length;
    let paidCount = 0;
    let paidAmount = 0;
    let deferredCount = 0;
    let deferredAmount = 0;

    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      if (getOrderPaymentStatus(o) === 'paid') {
        paidCount += 1;
        paidAmount += o.estimatedAmount || 0;
      } else {
        deferredCount += 1;
        deferredAmount += o.estimatedAmount || 0;
      }
    }
    return { total, active, completed, paidCount, paidAmount, deferredCount, deferredAmount };
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (paymentFilter !== 'all' && getOrderPaymentStatus(item) !== paymentFilter) return false;
      if (!q) return true;
      return (
        item.orderCode.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.clientName.toLowerCase().includes(q) ||
        item.details.toLowerCase().includes(q)
      );
    });
  }, [orders, filter, paymentFilter, search]);

  const openNewSheet = (duplicateFrom?: WorkOrder) => {
    if (!canEdit) return;
    setFormError(null);
    if (duplicateFrom) {
      setEditing(null);
      setOrderCode(generateSuggestedCode(orders.length));
      setTitle(duplicateFrom.title);
      setClientName(duplicateFrom.clientName);
      setDetails(duplicateFrom.details);
      setPriority(duplicateFrom.priority);
      setDueDate(getTodayDateString());
      setEstimatedAmount(String(duplicateFrom.estimatedAmount || 0));
      setPaymentStatus(getOrderPaymentStatus(duplicateFrom));
      setThumbnailDataUrl(duplicateFrom.thumbnailDataUrl || '');
    } else {
      setEditing(null);
      setOrderCode(generateSuggestedCode(orders.length));
      setTitle('');
      setClientName('');
      setDetails('');
      setPriority('normal');
      setDueDate(getTodayDateString());
      setEstimatedAmount('0');
      setPaymentStatus('deferred');
      setThumbnailDataUrl('');
    }
    setSheetOpen(true);
  };

  const openEditSheet = (order: WorkOrder) => {
    if (!canEdit) return;
    setFormError(null);
    setEditing(order);
    setOrderCode(order.orderCode);
    setTitle(order.title);
    setClientName(order.clientName);
    setDetails(order.details);
    setPriority(order.priority);
    setDueDate(order.dueDate);
    setEstimatedAmount(String(order.estimatedAmount ?? 0));
    setPaymentStatus(getOrderPaymentStatus(order));
    setThumbnailDataUrl(order.thumbnailDataUrl || '');
    setSheetOpen(true);
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFormError(null);
    setCompressingImage(true);
    try {
      const compressed = await compressWorkOrderImage(file);
      setThumbnailDataUrl(compressed.dataUrl);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر إرفاق الصورة.');
    } finally {
      setCompressingImage(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanCode = orderCode.trim().slice(0, LIMITS.ORDER_CODE_MAX);
    const cleanTitle = title.trim().slice(0, LIMITS.TITLE_MAX);
    const cleanClient = clientName.trim().slice(0, LIMITS.CLIENT_NAME_MAX);
    const cleanDetails = details.trim().slice(0, LIMITS.DETAILS_MAX);
    const parsedAmount = Math.max(0, Math.min(LIMITS.MAX_WORK_AMOUNT, Number(estimatedAmount) || 0));

    if (!cleanCode) {
      setFormError('يرجى إدخال رقم أمر الشغل.');
      return;
    }
    if (!cleanTitle) {
      setFormError('يرجى إدخال عنوان الطلب.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      setFormError('يرجى اختيار تاريخ تسليم صحيح.');
      return;
    }

    setSaving(true);
    setFormError(null);
    const basePath = `workspaces/${workspaceId}/workOrders`;

    try {
      if (editing) {
        const docRef = doc(db, 'workspaces', workspaceId, 'workOrders', editing.id);
        await commitOfflineSafeWrite(
          updateDoc(docRef, {
            orderCode: cleanCode,
            title: cleanTitle,
            clientName: cleanClient,
            details: cleanDetails,
            priority,
            dueDate,
            estimatedAmount: parsedAmount,
            paymentStatus,
            thumbnailDataUrl,
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          `${basePath}/${editing.id}`
        );
      } else {
        const docRef = doc(collection(db, 'workspaces', workspaceId, 'workOrders'));
        await commitOfflineSafeWrite(
          setDoc(docRef, {
            workspaceId,
            ownerId: uid,
            orderCode: cleanCode,
            title: cleanTitle,
            clientName: cleanClient,
            details: cleanDetails,
            priority,
            status: 'new' as WorkOrderStatus,
            dueDate,
            estimatedAmount: parsedAmount,
            paymentStatus,
            ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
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

  const handleStatusChange = async (order: WorkOrder, nextStatus: WorkOrderStatus) => {
    if (!canEdit) return;
    const path = `workspaces/${workspaceId}/workOrders/${order.id}`;
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'workOrders', order.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
  };

  const handleTogglePaymentStatus = async (order: WorkOrder) => {
    if (!canEdit || order.status === 'cancelled') return;
    const nextPaymentStatus: PaymentStatus =
      getOrderPaymentStatus(order) === 'paid' ? 'deferred' : 'paid';
    const path = `workspaces/${workspaceId}/workOrders/${order.id}`;
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'workOrders', order.id), {
        paymentStatus: nextPaymentStatus,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
  };

  const handleDelete = async (orderId: string) => {
    if (!canEdit) return;
    const path = `workspaces/${workspaceId}/workOrders/${orderId}`;
    await commitOfflineSafeWrite(
      deleteDoc(doc(db, 'workspaces', workspaceId, 'workOrders', orderId)),
      OperationType.DELETE,
      path
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-amber-600 dark:text-amber-500">
            01. التشغيل والمتابعة
          </span>
          <h2 className="text-2xl sm:text-[1.75rem] font-black text-slate-900 dark:text-[#F4F4F5] mt-1">
            طلبات أمر الشغل
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
            تابع الطلبات المفتوحة، مواعيد التسليم، وصور الأعمال المرفقة
          </p>
        </div>
        {canEdit ? (
          <button
            type="button"
            onClick={() => openNewSheet()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4.5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>أمر شغل جديد</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
            <Eye className="h-4 w-4" />
            <span>صلاحية اطلاع فقط</span>
          </span>
        )}
      </div>

      {/* 3-metric summary strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-slate-500 dark:text-zinc-400">إجمالي الأوامر</div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono-nums text-slate-900 dark:text-[#F4F4F5]">
            {stats.total}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
            نشط {stats.active} · مكتمل {stats.completed}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">مدفوع</div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono-nums text-emerald-600 dark:text-emerald-400 truncate">
            {stats.paidAmount.toLocaleString('ar-EG')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
            {stats.paidCount} طلب · {currency}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
          <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">آجل</div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono-nums text-amber-600 dark:text-amber-400 truncate">
            {stats.deferredAmount.toLocaleString('ar-EG')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
            {stats.deferredCount} طلب · {currency}
          </div>
        </div>
      </div>

      {/* Search & Filter */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-zinc-500" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث برقم الأمر أو العميل أو العنوان..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] pr-10 pl-4 text-sm text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#1C1C1F] border border-transparent dark:border-white/[0.08] overflow-x-auto">
            {(
              [
                { key: 'all', label: 'الكل' },
                { key: 'new', label: 'جديد' },
                { key: 'in_progress', label: 'قيد التنفيذ' },
                { key: 'completed', label: 'مكتمل' },
                { key: 'cancelled', label: 'ملغي' },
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

      {/* List */}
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
            <ClipboardList className="h-6 w-6 text-slate-400 dark:text-zinc-500" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-[#F4F4F5]">
            لا توجد أوامر شغل مطابقة
          </h3>
          <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-sm">
            {canEdit
              ? 'أضف أول أمر شغل لمتابعة المهام ومواعيد التسليم وإرفاق صورة توضيحية.'
              : 'لم تتم إضافة أوامر شغل في هذا القسم بعد.'}
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={() => openNewSheet()}
              className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة أمر شغل</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map((order) => {
            const isLocked = order.status === 'completed' || order.status === 'cancelled';
            return (
              <div
                key={order.id}
                className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-5 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-zinc-400">
                      <span className="font-mono-nums font-bold text-slate-800 dark:text-zinc-200">
                        {order.orderCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${PRIORITY_COLOR[order.priority]}`}>
                        {PRIORITY_LABEL[order.priority]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>تسليم {formatArabicDate(order.dueDate)}</span>
                    </div>
                    <span className={`font-semibold ${STATUS_COLOR[order.status]}`}>
                      {STATUS_LABEL[order.status]}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-start gap-3">
                    {order.thumbnailDataUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewImage({
                            src: order.thumbnailDataUrl || '',
                            title: `${order.orderCode} - ${order.title}`,
                          })
                        }
                        aria-label={`عرض صورة ${order.title}`}
                        className="h-14 w-14 rounded-xl overflow-hidden border border-slate-200 dark:border-white/[0.08] shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
                      >
                        <img
                          src={order.thumbnailDataUrl}
                          alt={order.title}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    )}

                    <div className="min-w-0 flex-1">
                      <h3 className="text-base font-bold text-slate-900 dark:text-[#F4F4F5] leading-snug">
                        {order.title}
                      </h3>

                      {order.clientName && (
                        <p className="mt-0.5 text-sm text-slate-600 dark:text-zinc-300">
                          العميل: {order.clientName}
                        </p>
                      )}

                      {order.details && (
                        <p className="mt-1.5 text-sm text-slate-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                          {order.details}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-sm font-semibold font-mono-nums text-slate-800 dark:text-zinc-200">
                      {order.estimatedAmount > 0
                        ? `${order.estimatedAmount.toLocaleString('ar-EG')} ${currency}`
                        : 'بدون تكلفة محددة'}
                    </div>
                    {order.status !== 'cancelled' && (
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => void handleTogglePaymentStatus(order)}
                        className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                          canEdit ? 'cursor-pointer' : 'cursor-default opacity-85'
                        } ${
                          getOrderPaymentStatus(order) === 'paid'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-400 hover:bg-amber-500/25'
                        }`}
                      >
                        {getOrderPaymentStatus(order) === 'paid' ? (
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
                    )}
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1.5">
                      {order.status === 'new' && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(order, 'in_progress')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-500/25 transition-colors cursor-pointer"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>بدء التنفيذ</span>
                        </button>
                      )}

                      {order.status === 'in_progress' && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(order, 'completed')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>إتمام</span>
                        </button>
                      )}

                      {!isLocked ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditSheet(order)}
                            aria-label="تعديل أمر الشغل"
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(order, 'cancelled')}
                            aria-label="إلغاء أمر الشغل"
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                          >
                            <XCircle className="h-4 w-4" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openNewSheet(order)}
                          aria-label="تكرار كأمر شغل جديد"
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <Copy className="h-4 w-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDelete(order.id)}
                        aria-label="حذف أمر الشغل"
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

      {/* Lightbox preview */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#1C1C1F] border border-slate-200 dark:border-white/[0.08] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-white/[0.08]">
              <h3 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5] truncate">
                {previewImage.title}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                aria-label="إغلاق الصورة"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-3 bg-slate-100 dark:bg-[#111113] flex items-center justify-center">
              <img
                src={previewImage.src}
                alt={previewImage.title}
                className="max-h-[70vh] w-auto rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}

      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editing ? 'تعديل أمر الشغل' : 'إضافة أمر شغل جديد'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 text-sm text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                رقم أمر الشغل
              </label>
              <input
                type="text"
                value={orderCode}
                onChange={(e) => setOrderCode(e.target.value)}
                maxLength={LIMITS.ORDER_CODE_MAX}
                required
                dir="ltr"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                الأولوية
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as WorkOrderPriority)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              >
                <option value="normal">عادي</option>
                <option value="important">مهم</option>
                <option value="urgent">عاجل</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              عنوان أمر الشغل *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={LIMITS.TITLE_MAX}
              required
              placeholder="مثال: صيانة لوحة كهرباء، تجهيز طلبية..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              اسم العميل أو الجهة
            </label>
            <input
              type="text"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              maxLength={LIMITS.CLIENT_NAME_MAX}
              placeholder="اختياري"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                موعد التسليم
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                required
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                القيمة التقديرية ({currency})
              </label>
              <input
                type="number"
                min={0}
                max={LIMITS.MAX_WORK_AMOUNT}
                step="any"
                value={estimatedAmount}
                onChange={(e) => setEstimatedAmount(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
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

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              صورة صغيرة للعمل (اختياري)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleImagePick(e)}
              className="hidden"
            />
            {thumbnailDataUrl ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={thumbnailDataUrl}
                    alt="معاينة صورة العمل"
                    className="h-14 w-14 rounded-lg object-cover border border-slate-200 dark:border-white/[0.08] shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                      تم إرفاق صورة مصغّرة
                    </div>
                    <div className="text-[11px] font-mono-nums text-amber-600 dark:text-amber-400">
                      الحجم المضغوط: {estimateDataUrlKB(thumbnailDataUrl)} KB
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={compressingImage}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.08] text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    تغيير
                  </button>
                  <button
                    type="button"
                    onClick={() => setThumbnailDataUrl('')}
                    aria-label="إزالة الصورة"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={compressingImage}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-white/[0.14] bg-slate-50/70 dark:bg-[#111113] px-3 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer"
              >
                <Camera className="h-4 w-4 text-amber-500" />
                <span>
                  {compressingImage
                    ? 'جاري ضغط الصورة...'
                    : 'التقاط أو اختيار صورة (تُضغط تلقائياً بحجم صغير)'}
                </span>
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
              تفاصيل العمل والملاحظات
            </label>
            <textarea
              rows={3}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={LIMITS.DETAILS_MAX}
              placeholder="اكتب أي تفاصيل أو مواصفات مطلوبة..."
              className="w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
            />
          </div>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving || compressingImage}
              className="flex-1 min-h-[48px] rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'إضافة أمر الشغل'}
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
