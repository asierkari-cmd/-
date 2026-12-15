import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { commitOfflineSafeWrite, db, OperationType } from '../firebase';
import {
  LIMITS,
  type CalendarReminder,
  type LedgerEntry,
  type LedgerEntryType,
  type PaymentStatus,
  type PermissionsMap,
  type SubscriptionItem,
  type WorkOrder,
  type WorkOrderPriority,
  type WorkOrderStatus,
} from '../types';
import { getTodayDateString } from './dates';
import { isValidThumbnailDataUrl } from './imageCompress';

export const LAST_BACKUP_STORAGE_KEY = 'munjiz_last_backup_at';

export interface WorkspaceBackupFile {
  app: 'munjiz';
  version: 1;
  exportedAt: string;
  workspaceName: string;
  currency: string;
  workOrders: {
    id: string;
    orderCode: string;
    title: string;
    clientName: string;
    details: string;
    priority: 'normal' | 'important' | 'urgent';
    status: 'new' | 'in_progress' | 'completed' | 'cancelled';
    dueDate: string;
    estimatedAmount: number;
    paymentStatus?: PaymentStatus;
    thumbnailDataUrl?: string;
  }[];
  subscriptions: {
    id: string;
    name: string;
    code: string;
    startDate: string;
    endDateTime: string;
    alertLeadMinutes: number;
    alertEnabled: boolean;
    alertNotified: boolean;
    notes: string;
    paymentStatus?: PaymentStatus;
  }[];
  ledgerEntries: {
    id: string;
    type: 'income' | 'expense' | 'debt';
    amount: number;
    reason: string;
    counterparty: string;
    entryDate: string;
    settled: boolean;
    notes: string;
  }[];
  calendarReminders: {
    id: string;
    title: string;
    details: string;
    targetDate: string;
    targetTime: string;
    alertEnabled: boolean;
    alertNotified: boolean;
    completed: boolean;
  }[];
}

export interface RestoreSummary {
  orders: number;
  subscriptions: number;
  ledger: number;
  calendar: number;
  skipped: number;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

export function getLastBackupTimestamp(): string | null {
  try {
    return localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function exportWorkspaceBackup(params: {
  workspaceName: string;
  currency: string;
  orders: WorkOrder[];
  subscriptions: SubscriptionItem[];
  ledgerEntries: LedgerEntry[];
  reminders: CalendarReminder[];
}): string {
  const exportedAt = new Date().toISOString();
  const payload: WorkspaceBackupFile = {
    app: 'munjiz',
    version: 1,
    exportedAt,
    workspaceName: params.workspaceName,
    currency: params.currency,
    workOrders: params.orders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      title: o.title,
      clientName: o.clientName,
      details: o.details,
      priority: o.priority,
      status: o.status,
      dueDate: o.dueDate,
      estimatedAmount: o.estimatedAmount,
      ...(o.paymentStatus ? { paymentStatus: o.paymentStatus } : {}),
      ...(o.thumbnailDataUrl ? { thumbnailDataUrl: o.thumbnailDataUrl } : {}),
    })),
    subscriptions: params.subscriptions.map((s) => ({
      id: s.id,
      name: s.name,
      code: s.code,
      startDate: s.startDate,
      endDateTime: s.endDateTime,
      alertLeadMinutes: s.alertLeadMinutes,
      alertEnabled: s.alertEnabled,
      alertNotified: s.alertNotified,
      notes: s.notes,
      ...(s.paymentStatus ? { paymentStatus: s.paymentStatus } : {}),
    })),
    ledgerEntries: params.ledgerEntries.map((l) => ({
      id: l.id,
      type: l.type,
      amount: l.amount,
      reason: l.reason,
      counterparty: l.counterparty,
      entryDate: l.entryDate,
      settled: l.settled,
      notes: l.notes,
    })),
    calendarReminders: params.reminders.map((r) => ({
      id: r.id,
      title: r.title,
      details: r.details,
      targetDate: r.targetDate,
      targetTime: r.targetTime,
      alertEnabled: r.alertEnabled,
      alertNotified: r.alertNotified,
      completed: r.completed,
    })),
  };

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `munjiz-backup-${getTodayDateString()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  try {
    localStorage.setItem(LAST_BACKUP_STORAGE_KEY, exportedAt);
  } catch {
    // Ignore storage quota errors
  }

  return exportedAt;
}

export function parseWorkspaceBackup(rawText: string): WorkspaceBackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('ملف النسخة الاحتياطية غير صالح (تنسيق JSON غير صحيح).');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('ملف النسخة الاحتياطية غير صالح.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'munjiz') {
    throw new Error('هذا الملف ليس نسخة احتياطية خاصة بتطبيق مُنجز.');
  }

  const today = getTodayDateString();
  const workOrdersRaw = Array.isArray(obj.workOrders) ? obj.workOrders : [];
  const subsRaw = Array.isArray(obj.subscriptions) ? obj.subscriptions : [];
  const ledgerRaw = Array.isArray(obj.ledgerEntries) ? obj.ledgerEntries : [];
  const calendarRaw = Array.isArray(obj.calendarReminders) ? obj.calendarReminders : [];

  const workOrders = workOrdersRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const orderCode = String(item.orderCode ?? '').trim().slice(0, LIMITS.ORDER_CODE_MAX);
      const title = String(item.title ?? '').trim().slice(0, LIMITS.TITLE_MAX);
      const priority: WorkOrderPriority =
        item.priority === 'important' || item.priority === 'urgent' ? item.priority : 'normal';
      const status: WorkOrderStatus =
        item.status === 'in_progress' || item.status === 'completed' || item.status === 'cancelled'
          ? item.status
          : 'new';
      const dueDate =
        typeof item.dueDate === 'string' && DATE_RE.test(item.dueDate) ? item.dueDate : today;
      const estimatedAmount = Math.max(
        0,
        Math.min(LIMITS.MAX_WORK_AMOUNT, Number(item.estimatedAmount) || 0)
      );
      const thumbnailDataUrl = isValidThumbnailDataUrl(item.thumbnailDataUrl)
        ? item.thumbnailDataUrl
        : '';

      const paymentStatus: PaymentStatus | undefined =
        item.paymentStatus === 'paid' || item.paymentStatus === 'deferred'
          ? item.paymentStatus
          : undefined;

      return {
        id: typeof item.id === 'string' ? item.id : '',
        orderCode: orderCode || 'WO-1001',
        title,
        clientName: String(item.clientName ?? '').trim().slice(0, LIMITS.CLIENT_NAME_MAX),
        details: String(item.details ?? '').trim().slice(0, LIMITS.DETAILS_MAX),
        priority,
        status,
        dueDate,
        estimatedAmount,
        ...(paymentStatus ? { paymentStatus } : {}),
        ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
      };
    })
    .filter((o) => o.title.length > 0);

  const subscriptions = subsRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const name = String(item.name ?? '').trim().slice(0, LIMITS.TITLE_MAX);
      const code = String(item.code ?? '').trim().slice(0, LIMITS.SUB_CODE_MAX);
      const startDate =
        typeof item.startDate === 'string' && DATE_RE.test(item.startDate) ? item.startDate : today;
      const endDateTime =
        typeof item.endDateTime === 'string' && DATETIME_RE.test(item.endDateTime)
          ? item.endDateTime
          : `${today}T12:00`;
      const alertLeadMinutes = Math.max(
        0,
        Math.min(LIMITS.MAX_LEAD_MINUTES, Number(item.alertLeadMinutes) || 0)
      );
      const paymentStatus: PaymentStatus | undefined =
        item.paymentStatus === 'paid' || item.paymentStatus === 'deferred'
          ? item.paymentStatus
          : undefined;

      return {
        id: typeof item.id === 'string' ? item.id : '',
        name,
        code,
        startDate,
        endDateTime,
        alertLeadMinutes,
        alertEnabled: item.alertEnabled !== false,
        alertNotified: Boolean(item.alertNotified),
        notes: String(item.notes ?? '').trim().slice(0, LIMITS.NOTES_MAX),
        ...(paymentStatus ? { paymentStatus } : {}),
      };
    })
    .filter((s) => s.name.length > 0 && s.code.length > 0);

  const ledgerEntries = ledgerRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const type: LedgerEntryType =
        item.type === 'income' || item.type === 'debt' ? item.type : 'expense';
      const amount = Math.max(0, Math.min(LIMITS.MAX_AMOUNT, Number(item.amount) || 0));
      const reason = String(item.reason ?? '').trim().slice(0, LIMITS.REASON_MAX);
      const entryDate =
        typeof item.entryDate === 'string' && DATE_RE.test(item.entryDate) ? item.entryDate : today;

      return {
        id: typeof item.id === 'string' ? item.id : '',
        type,
        amount,
        reason,
        counterparty: String(item.counterparty ?? '').trim().slice(0, LIMITS.COUNTERPARTY_MAX),
        entryDate,
        settled: Boolean(item.settled),
        notes: String(item.notes ?? '').trim().slice(0, LIMITS.NOTES_MAX),
      };
    })
    .filter((l) => l.reason.length > 0);

  const calendarReminders = calendarRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const title = String(item.title ?? '').trim().slice(0, LIMITS.TITLE_MAX);
      const targetDate =
        typeof item.targetDate === 'string' && DATE_RE.test(item.targetDate)
          ? item.targetDate
          : today;
      const targetTime =
        typeof item.targetTime === 'string' && TIME_RE.test(item.targetTime)
          ? item.targetTime
          : '09:00';

      return {
        id: typeof item.id === 'string' ? item.id : '',
        title,
        details: String(item.details ?? '').trim().slice(0, LIMITS.DETAILS_MAX),
        targetDate,
        targetTime,
        alertEnabled: item.alertEnabled !== false,
        alertNotified: Boolean(item.alertNotified),
        completed: Boolean(item.completed),
      };
    })
    .filter((r) => r.title.length > 0);

  return {
    app: 'munjiz',
    version: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    workspaceName: String(obj.workspaceName ?? ''),
    currency: String(obj.currency ?? ''),
    workOrders,
    subscriptions,
    ledgerEntries,
    calendarReminders,
  };
}

export async function restoreWorkspaceBackup(params: {
  workspaceId: string;
  uid: string;
  backup: WorkspaceBackupFile;
  isOwner: boolean;
  permissions: PermissionsMap;
  existingOrderIds: Set<string>;
  existingSubIds: Set<string>;
  existingLedgerIds: Set<string>;
  existingReminderIds: Set<string>;
}): Promise<RestoreSummary> {
  const { workspaceId, uid, backup, isOwner, permissions } = params;
  const summary: RestoreSummary = {
    orders: 0,
    subscriptions: 0,
    ledger: 0,
    calendar: 0,
    skipped: 0,
  };

  const canOrders = isOwner || permissions.orders === 'edit';
  const canSubs = isOwner || permissions.subscriptions === 'edit';
  const canLedger = isOwner || permissions.ledger === 'edit';
  const canCal = isOwner || permissions.calendar === 'edit';

  if (canOrders) {
    for (const item of backup.workOrders) {
      if (item.id && params.existingOrderIds.has(item.id)) {
        summary.skipped += 1;
        continue;
      }
      const docRef =
        item.id && VALID_ID_RE.test(item.id)
          ? doc(db, 'workspaces', workspaceId, 'workOrders', item.id)
          : doc(collection(db, 'workspaces', workspaceId, 'workOrders'));
      await commitOfflineSafeWrite(
        setDoc(docRef, {
          workspaceId,
          ownerId: uid,
          orderCode: item.orderCode,
          title: item.title,
          clientName: item.clientName,
          details: item.details,
          priority: item.priority,
          status: item.status,
          dueDate: item.dueDate,
          estimatedAmount: item.estimatedAmount,
          ...(item.paymentStatus ? { paymentStatus: item.paymentStatus } : {}),
          ...(item.thumbnailDataUrl ? { thumbnailDataUrl: item.thumbnailDataUrl } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        `workspaces/${workspaceId}/workOrders`
      );
      summary.orders += 1;
    }
  } else {
    summary.skipped += backup.workOrders.length;
  }

  if (canSubs) {
    for (const item of backup.subscriptions) {
      if (item.id && params.existingSubIds.has(item.id)) {
        summary.skipped += 1;
        continue;
      }
      const docRef =
        item.id && VALID_ID_RE.test(item.id)
          ? doc(db, 'workspaces', workspaceId, 'subscriptions', item.id)
          : doc(collection(db, 'workspaces', workspaceId, 'subscriptions'));
      await commitOfflineSafeWrite(
        setDoc(docRef, {
          workspaceId,
          ownerId: uid,
          name: item.name,
          code: item.code,
          startDate: item.startDate,
          endDateTime: item.endDateTime,
          alertLeadMinutes: item.alertLeadMinutes,
          alertEnabled: item.alertEnabled,
          alertNotified: item.alertNotified,
          notes: item.notes,
          ...(item.paymentStatus ? { paymentStatus: item.paymentStatus } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        `workspaces/${workspaceId}/subscriptions`
      );
      summary.subscriptions += 1;
    }
  } else {
    summary.skipped += backup.subscriptions.length;
  }

  if (canLedger) {
    for (const item of backup.ledgerEntries) {
      if (item.id && params.existingLedgerIds.has(item.id)) {
        summary.skipped += 1;
        continue;
      }
      const docRef =
        item.id && VALID_ID_RE.test(item.id)
          ? doc(db, 'workspaces', workspaceId, 'ledgerEntries', item.id)
          : doc(collection(db, 'workspaces', workspaceId, 'ledgerEntries'));
      await commitOfflineSafeWrite(
        setDoc(docRef, {
          workspaceId,
          ownerId: uid,
          type: item.type,
          amount: item.amount,
          reason: item.reason,
          counterparty: item.counterparty,
          entryDate: item.entryDate,
          settled: item.settled,
          notes: item.notes,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        `workspaces/${workspaceId}/ledgerEntries`
      );
      summary.ledger += 1;
    }
  } else {
    summary.skipped += backup.ledgerEntries.length;
  }

  if (canCal) {
    for (const item of backup.calendarReminders) {
      if (item.id && params.existingReminderIds.has(item.id)) {
        summary.skipped += 1;
        continue;
      }
      const docRef =
        item.id && VALID_ID_RE.test(item.id)
          ? doc(db, 'workspaces', workspaceId, 'calendarReminders', item.id)
          : doc(collection(db, 'workspaces', workspaceId, 'calendarReminders'));
      await commitOfflineSafeWrite(
        setDoc(docRef, {
          workspaceId,
          ownerId: uid,
          title: item.title,
          details: item.details,
          targetDate: item.targetDate,
          targetTime: item.targetTime,
          alertEnabled: item.alertEnabled,
          alertNotified: item.alertNotified,
          completed: item.completed,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        OperationType.CREATE,
        `workspaces/${workspaceId}/calendarReminders`
      );
      summary.calendar += 1;
    }
  } else {
    summary.skipped += backup.calendarReminders.length;
  }

  return summary;
}
