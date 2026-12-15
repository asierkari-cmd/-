import type { Timestamp } from 'firebase/firestore';

export type TabKey = 'orders' | 'subscriptions' | 'ledger' | 'calendar' | 'members';
export type ModuleKey = 'orders' | 'subscriptions' | 'ledger' | 'calendar';
export type PermissionLevel = 'none' | 'view' | 'edit';
export type UserRole = 'manager' | 'editor' | 'accountant' | 'viewer' | 'custom';
export type MemberAuthType = 'gmail' | 'password';

export type WorkOrderPriority = 'normal' | 'important' | 'urgent';
export type WorkOrderStatus = 'new' | 'in_progress' | 'completed' | 'cancelled';
export type LedgerEntryType = 'income' | 'expense' | 'debt';
export type PaymentStatus = 'paid' | 'deferred';

export type PermissionsMap = Record<ModuleKey, PermissionLevel>;

export const ROLE_PRESETS: Record<
  Exclude<UserRole, 'custom'>,
  { label: string; description: string; permissions: PermissionsMap }
> = {
  manager: {
    label: 'مدير',
    description: 'صلاحية كاملة للاطلاع والتعديل في جميع الأقسام',
    permissions: { orders: 'edit', subscriptions: 'edit', ledger: 'edit', calendar: 'edit' },
  },
  editor: {
    label: 'موظف تشغيل',
    description: 'تعديل أوامر الشغل والاشتراكات والنتيجة، والاطلاع على الحسابات',
    permissions: { orders: 'edit', subscriptions: 'edit', ledger: 'view', calendar: 'edit' },
  },
  accountant: {
    label: 'محاسب',
    description: 'تعديل مفكرة الحسابات والاطلاع على أوامر الشغل والاشتراكات',
    permissions: { orders: 'view', subscriptions: 'view', ledger: 'edit', calendar: 'view' },
  },
  viewer: {
    label: 'مُطّلع فقط',
    description: 'مشاهدة البيانات في جميع الأقسام بدون تعديل',
    permissions: { orders: 'view', subscriptions: 'view', ledger: 'view', calendar: 'view' },
  },
};

export const ROLE_LABELS: Record<UserRole, string> = {
  manager: 'مدير',
  editor: 'موظف تشغيل',
  accountant: 'محاسب',
  viewer: 'مُطّلع فقط',
  custom: 'صلاحية مخصصة',
};

export const ADMIN_EMAIL = 'asierkari@gmail.com';
export const PASSWORD_USER_DOMAIN = 'users.munjiz.app';

export type LoginAlertReason = 'wrong_credentials' | 'unauthorized_gmail' | 'suspended_account';

export interface LoginAlert {
  id: string;
  attemptedIdentity: string;
  method: MemberAuthType;
  reason: LoginAlertReason;
  userAgent: string;
  read: boolean;
  createdAt?: Timestamp;
}

function fnv1aHex(input: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function normalizeLoginName(name: string): string {
  return name.trim().replace(/^@+/, '').replace(/\s+/g, ' ');
}

export function nameToCredentials(rawName: string): {
  cleanName: string;
  normKey: string;
  authEmail: string;
  authPassword: string;
} {
  const cleanName = normalizeLoginName(rawName);
  const normKey = cleanName.toLowerCase();
  const e1 = fnv1aHex(`nm_e1:${normKey}`, 0x811c9dc5);
  const e2 = fnv1aHex(`nm_e2:${normKey.split('').reverse().join('')}`, 0x9e3779b9);
  const e3 = fnv1aHex(`nm_e3:${normKey.length}:${normKey}`, 0x85ebca6b);

  const p1 = fnv1aHex(`nm_p1:${normKey}`, 0xc2b2ae35);
  const p2 = fnv1aHex(`nm_p2:${normKey.split('').reverse().join('')}`, 0x27d4eb2f);
  const p3 = fnv1aHex(`nm_p3:${normKey.length}:${normKey}`, 0x165667b1);

  return {
    cleanName,
    normKey,
    authEmail: `n_${e1}${e2}${e3}@${PASSWORD_USER_DOMAIN}`,
    authPassword: `MNJ#${p1}_${p2}_${p3}!`,
  };
}

export const LIMITS = {
  DISPLAY_NAME_MAX: 120,
  USERNAME_MAX: 40,
  PASSWORD_MIN: 6,
  PASSWORD_MAX: 72,
  CURRENCY_MAX: 16,
  EMAIL_MAX: 160,
  ORDER_CODE_MAX: 40,
  TITLE_MAX: 140,
  CLIENT_NAME_MAX: 120,
  DETAILS_MAX: 1000,
  SUB_CODE_MAX: 80,
  NOTES_MAX: 600,
  REASON_MAX: 240,
  COUNTERPARTY_MAX: 120,
  MAX_AMOUNT: 1000000000,
  MAX_WORK_AMOUNT: 100000000,
  MAX_LEAD_MINUTES: 43200,
  THUMBNAIL_MAX: 90000,
  LOGO_MAX: 90000,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  currency: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WorkspaceDoc {
  id: string;
  ownerId: string;
  ownerEmail: string;
  name: string;
  currency: string;
  logoDataUrl?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  ownerId: string;
  authType?: MemberAuthType;
  username?: string;
  memberUid?: string;
  memberEmail: string;
  memberName: string;
  role?: UserRole;
  permissions: PermissionsMap;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  workspaceName: string;
  workspaceCurrency?: string;
  ownerId: string;
  ownerEmail: string;
  authType?: MemberAuthType;
  username?: string;
  memberUid?: string;
  memberEmail: string;
  memberName: string;
  role?: UserRole;
  permissions: PermissionsMap;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ActiveWorkspaceContext {
  workspaceId: string;
  workspaceName: string;
  ownerEmail: string;
  isOwner: boolean;
  currency: string;
  logoDataUrl?: string;
  role?: UserRole;
  permissions: PermissionsMap;
}

export interface WorkOrder {
  id: string;
  workspaceId: string;
  ownerId: string;
  orderCode: string;
  title: string;
  clientName: string;
  details: string;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  dueDate: string;
  estimatedAmount: number;
  paymentStatus?: PaymentStatus;
  thumbnailDataUrl?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SubscriptionItem {
  id: string;
  workspaceId: string;
  ownerId: string;
  name: string;
  code: string;
  startDate: string;
  endDateTime: string;
  alertLeadMinutes: number;
  alertEnabled: boolean;
  alertNotified: boolean;
  notes: string;
  paymentStatus?: PaymentStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LedgerEntry {
  id: string;
  workspaceId: string;
  ownerId: string;
  type: LedgerEntryType;
  amount: number;
  reason: string;
  counterparty: string;
  entryDate: string;
  settled: boolean;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CalendarReminder {
  id: string;
  workspaceId: string;
  ownerId: string;
  title: string;
  details: string;
  targetDate: string;
  targetTime: string;
  alertEnabled: boolean;
  alertNotified: boolean;
  completed: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ActiveAlert {
  id: string;
  source: 'subscription' | 'calendar' | 'security';
  title: string;
  subtitle: string;
  codeOrTime: string;
}

export function emailToKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/\./g, '_dot_')
    .replace(/@/g, '_at_')
    .replace(/[^a-z0-9_-]/g, '_');
}
