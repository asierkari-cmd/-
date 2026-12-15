import React, { useState } from 'react';
import {
  Check,
  CheckCheck,
  Copy,
  Mail,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserCog,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  commitOfflineSafeWrite,
  db,
  OperationType,
  provisionPasswordUserAccount,
} from '../firebase';
import {
  emailToKey,
  LIMITS,
  nameToCredentials,
  ROLE_LABELS,
  ROLE_PRESETS,
  type LoginAlert,
  type LoginAlertReason,
  type MemberAuthType,
  type ModuleKey,
  type PermissionLevel,
  type PermissionsMap,
  type UserRole,
  type WorkspaceMember,
} from '../types';
import { BottomSheet } from './BottomSheet';

interface MembersViewProps {
  workspaceId: string;
  workspaceName: string;
  workspaceCurrency: string;
  ownerId: string;
  ownerEmail: string;
  members: WorkspaceMember[];
  loading: boolean;
  loginAlerts: LoginAlert[];
  loadingAlerts: boolean;
}

type AdminSectionTab = 'users' | 'security';

const MODULE_LABELS: { key: ModuleKey; label: string }[] = [
  { key: 'orders', label: 'طلبات أمر الشغل' },
  { key: 'subscriptions', label: 'الاشتراكات والأكواد' },
  { key: 'ledger', label: 'مفكرة الحسابات' },
  { key: 'calendar', label: 'النتيجة والتنبيهات' },
];

const PERM_LABEL: Record<PermissionLevel, string> = {
  none: 'ممنوع',
  view: 'اطلاع فقط',
  edit: 'اطلاع وتعديل',
};

const REASON_LABELS: Record<LoginAlertReason, string> = {
  wrong_credentials: 'محاولة دخول باسم غير مسجل أو بيانات خاطئة',
  unauthorized_gmail: 'محاولة دخول ببريد Gmail غير مصرح به',
  suspended_account: 'محاولة دخول باسم موقوف أو حساب محذوف',
};

const ROLE_KEYS: Exclude<UserRole, 'custom'>[] = ['manager', 'editor', 'accountant', 'viewer'];

function detectMatchingRole(perms: PermissionsMap): UserRole {
  for (const r of ROLE_KEYS) {
    const p = ROLE_PRESETS[r].permissions;
    if (
      p.orders === perms.orders &&
      p.subscriptions === perms.subscriptions &&
      p.ledger === perms.ledger &&
      p.calendar === perms.calendar
    ) {
      return r;
    }
  }
  return 'custom';
}

function formatAlertTimestamp(ts?: { toDate?: () => Date }): string {
  if (!ts?.toDate) return 'الآن';
  return new Intl.DateTimeFormat('ar-EG', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(ts.toDate());
}

export const MembersView: React.FC<MembersViewProps> = ({
  workspaceId,
  workspaceName,
  workspaceCurrency,
  ownerId,
  ownerEmail,
  members,
  loading,
  loginAlerts,
  loadingAlerts,
}) => {
  const [sectionTab, setSectionTab] = useState<AdminSectionTab>('users');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<WorkspaceMember | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [authType, setAuthType] = useState<MemberAuthType>('password');
  const [loginName, setLoginName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [role, setRole] = useState<UserRole>('editor');
  const [permissions, setPermissions] = useState<PermissionsMap>({ ...ROLE_PRESETS.editor.permissions });
  const [active, setActive] = useState(true);

  const [createdNotice, setCreatedNotice] = useState<{
    name: string;
    roleLabel: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [copiedMemberId, setCopiedMemberId] = useState<string | null>(null);

  const unreadAlertsCount = loginAlerts.filter((a) => !a.read).length;

  const openNewSheet = () => {
    setFormError(null);
    setEditing(null);
    setAuthType('password');
    setLoginName('');
    setMemberEmail('');
    setMemberName('');
    setRole('editor');
    setPermissions({ ...ROLE_PRESETS.editor.permissions });
    setActive(true);
    setSheetOpen(true);
  };

  const openEditSheet = (member: WorkspaceMember) => {
    setFormError(null);
    setEditing(member);
    setAuthType(member.authType || 'gmail');
    setLoginName(member.username || member.memberName || '');
    setMemberEmail(member.memberEmail);
    setMemberName(member.memberName);
    setRole(member.role || detectMatchingRole(member.permissions));
    setPermissions({ ...member.permissions });
    setActive(member.active);
    setSheetOpen(true);
  };

  const handleSelectRole = (nextRole: Exclude<UserRole, 'custom'>) => {
    setRole(nextRole);
    setPermissions({ ...ROLE_PRESETS[nextRole].permissions });
  };

  const handleChangeModulePerm = (modKey: ModuleKey, lvl: PermissionLevel) => {
    setPermissions((prev) => {
      const updated = { ...prev, [modKey]: lvl };
      setRole(detectMatchingRole(updated));
      return updated;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (editing) {
      const cleanName = (memberName.trim() || editing.memberName || 'مستخدم').slice(
        0,
        LIMITS.DISPLAY_NAME_MAX
      );
      const memberKey = editing.id;
      const inviteId = `${workspaceId}__${memberKey}`;

      setSaving(true);
      try {
        const batch = writeBatch(db);
        const memberRef = doc(db, 'workspaces', workspaceId, 'members', memberKey);
        const inviteRef = doc(db, 'workspaceInvites', inviteId);

        batch.update(memberRef, {
          memberName: cleanName,
          role,
          permissions,
          active,
          updatedAt: serverTimestamp(),
        });
        batch.update(inviteRef, {
          workspaceName,
          workspaceCurrency,
          memberName: cleanName,
          role,
          permissions,
          active,
          updatedAt: serverTimestamp(),
        });

        await commitOfflineSafeWrite(
          batch.commit(),
          OperationType.UPDATE,
          `workspaces/${workspaceId}/members/${memberKey}`
        );
        setSheetOpen(false);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (authType === 'password') {
      const { cleanName, authEmail, authPassword } = nameToCredentials(loginName);
      const boundedName = cleanName.slice(0, LIMITS.USERNAME_MAX);

      if (boundedName.length < 3) {
        setFormError('يرجى كتابة الاسم للدخول (3 أحرف على الأقل، مثال: أحمد محمود).');
        return;
      }
      if (members.some((m) => m.memberEmail === authEmail)) {
        setFormError('هذا الاسم مسجل بالفعل في قائمة المستخدمين.');
        return;
      }

      setSaving(true);
      try {
        const memberUid = await provisionPasswordUserAccount(authEmail, authPassword, boundedName);
        const memberKey = memberUid;
        const inviteId = `${workspaceId}__${memberKey}`;

        const batch = writeBatch(db);
        batch.set(doc(db, 'workspaces', workspaceId, 'members', memberKey), {
          workspaceId,
          ownerId,
          authType: 'password',
          username: boundedName,
          memberUid,
          memberEmail: authEmail,
          memberName: boundedName,
          role,
          permissions,
          active,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'workspaceInvites', inviteId), {
          workspaceId,
          workspaceName,
          workspaceCurrency,
          ownerId,
          ownerEmail: ownerEmail.toLowerCase(),
          authType: 'password',
          username: boundedName,
          memberUid,
          memberEmail: authEmail,
          memberName: boundedName,
          role,
          permissions,
          active,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await commitOfflineSafeWrite(
          batch.commit(),
          OperationType.CREATE,
          `workspaces/${workspaceId}/members/${memberKey}`
        );

        setCreatedNotice({
          name: boundedName,
          roleLabel: ROLE_LABELS[role],
        });
        setCopiedCreds(false);
        setSheetOpen(false);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'تعذر إضافة الاسم للدخول.');
      } finally {
        setSaving(false);
      }
      return;
    }

    const cleanEmail = memberEmail.trim().toLowerCase().slice(0, LIMITS.EMAIL_MAX);
    const cleanName = (memberName.trim() || cleanEmail.split('@')[0] || 'مشترك').slice(
      0,
      LIMITS.DISPLAY_NAME_MAX
    );

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('يرجى إدخال بريد Gmail صحيح.');
      return;
    }
    if (cleanEmail === ownerEmail.toLowerCase()) {
      setFormError('هذا بريد الأدمن نفسه ولديه صلاحية كاملة بالفعل.');
      return;
    }

    const memberKey = emailToKey(cleanEmail);
    const inviteId = `${workspaceId}__${memberKey}`;

    setSaving(true);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'workspaces', workspaceId, 'members', memberKey), {
        workspaceId,
        ownerId,
        authType: 'gmail',
        username: '',
        memberUid: '',
        memberEmail: cleanEmail,
        memberName: cleanName,
        role,
        permissions,
        active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'workspaceInvites', inviteId), {
        workspaceId,
        workspaceName,
        workspaceCurrency,
        ownerId,
        ownerEmail: ownerEmail.toLowerCase(),
        authType: 'gmail',
        username: '',
        memberUid: '',
        memberEmail: cleanEmail,
        memberName: cleanName,
        role,
        permissions,
        active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await commitOfflineSafeWrite(
        batch.commit(),
        OperationType.CREATE,
        `workspaces/${workspaceId}/members/${memberKey}`
      );
      setSheetOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر إضافة المشترك.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (member: WorkspaceMember) => {
    const memberKey = member.id;
    const inviteId = `${workspaceId}__${memberKey}`;
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaces', workspaceId, 'members', memberKey), {
      active: !member.active,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'workspaceInvites', inviteId), {
      active: !member.active,
      updatedAt: serverTimestamp(),
    });
    await commitOfflineSafeWrite(
      batch.commit(),
      OperationType.UPDATE,
      `workspaces/${workspaceId}/members/${memberKey}`
    );
  };

  const handleDelete = async (member: WorkspaceMember) => {
    const memberKey = member.id;
    const inviteId = `${workspaceId}__${memberKey}`;
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', workspaceId, 'members', memberKey));
    batch.delete(doc(db, 'workspaceInvites', inviteId));
    await commitOfflineSafeWrite(
      batch.commit(),
      OperationType.DELETE,
      `workspaces/${workspaceId}/members/${memberKey}`
    );
  };

  const handleMarkAlertRead = async (alertId: string) => {
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'loginAlerts', alertId), { read: true }),
      OperationType.UPDATE,
      `loginAlerts/${alertId}`
    );
  };

  const handleMarkAllAlertsRead = async () => {
    const unread = loginAlerts.filter((a) => !a.read);
    if (unread.length === 0) return;
    const batch = writeBatch(db);
    for (const a of unread) {
      batch.update(doc(db, 'loginAlerts', a.id), { read: true });
    }
    await commitOfflineSafeWrite(batch.commit(), OperationType.UPDATE, 'loginAlerts');
  };

  const handleDeleteAlert = async (alertId: string) => {
    await commitOfflineSafeWrite(
      deleteDoc(doc(db, 'loginAlerts', alertId)),
      OperationType.DELETE,
      `loginAlerts/${alertId}`
    );
  };

  const handleClearAllAlerts = async () => {
    if (loginAlerts.length === 0) return;
    const batch = writeBatch(db);
    for (const a of loginAlerts) {
      batch.delete(doc(db, 'loginAlerts', a.id));
    }
    await commitOfflineSafeWrite(batch.commit(), OperationType.DELETE, 'loginAlerts');
  };

  const handleCopyCredentials = async () => {
    if (!createdNotice) return;
    const shareText = `رابط الدخول إلى ${workspaceName}:\n${window.location.origin}\n\nالاسم للدخول: ${createdNotice.name}\nالدور: ${createdNotice.roleLabel}`;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopiedCreds(true);
      window.setTimeout(() => setCopiedCreds(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleCopyMemberLogin = async (member: WorkspaceMember) => {
    const loginIdentity = member.username || member.memberName;
    const shareText =
      member.authType === 'password'
        ? `رابط الدخول إلى ${workspaceName}:\n${window.location.origin}\n\nالاسم للدخول: ${loginIdentity}`
        : `رابط الدخول إلى ${workspaceName}:\n${window.location.origin}\n\nالبريد المصرح به: ${member.memberEmail}`;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopiedMemberId(member.id);
      window.setTimeout(() => setCopiedMemberId(null), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const nameUsersCount = members.filter((m) => m.authType === 'password').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-amber-600 dark:text-amber-500">
            05. المستخدمين والأمان
          </span>
          <h2 className="text-2xl sm:text-[1.75rem] font-black text-slate-900 dark:text-[#F4F4F5] mt-1">
            المستخدمين والأدوار وسجل الأمان
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
            فعّل الدخول بالاسم فقط وحدد صلاحيات كل مستخدم على السحابة مع رصد أي محاولة غير مصرح بها
          </p>
        </div>

        <button
          type="button"
          onClick={openNewSheet}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4.5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>إضافة اسم للدخول</span>
        </button>
      </div>

      {/* Section Sub-Navigation: Users vs Security Alerts */}
      <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-slate-200/70 dark:bg-[#1C1C1F] border border-transparent dark:border-white/[0.08]">
        <button
          type="button"
          onClick={() => setSectionTab('users')}
          className={`min-h-[44px] rounded-xl px-3 py-2 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            sectionTab === 'users'
              ? 'bg-amber-500 text-[#111113] shadow-sm'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
          }`}
        >
          <Users className="h-4 w-4 shrink-0" />
          <span>المستخدمين ({members.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSectionTab('security')}
          className={`min-h-[44px] rounded-xl px-3 py-2 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            sectionTab === 'security'
              ? 'bg-rose-600 text-white shadow-sm'
              : unreadAlertsCount > 0
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
          }`}
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>تنبيهات الدخول ({unreadAlertsCount > 0 ? `${unreadAlertsCount} جديد` : loginAlerts.length})</span>
        </button>
      </div>

      {/* Quick Unread Security Alert Banner when viewing Users tab */}
      {sectionTab === 'users' && unreadAlertsCount > 0 && (
        <button
          type="button"
          onClick={() => setSectionTab('security')}
          className="w-full rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 flex items-center justify-between gap-3 text-right hover:bg-rose-500/15 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <ShieldAlert className="h-5 w-5 text-rose-500 shrink-0" />
            <div>
              <div className="text-sm font-bold text-rose-700 dark:text-rose-300">
                تنبيه: توجد {unreadAlertsCount} محاولة دخول غير مصرح بها
              </div>
              <div className="text-xs text-slate-600 dark:text-zinc-300">
                اضغط هنا لمراجعة تفاصيل المحاولات والتاريخ والحسابات المستخدمة
              </div>
            </div>
          </div>
          <span className="text-xs font-bold text-rose-600 dark:text-rose-400 shrink-0">
            عرض السجل
          </span>
        </button>
      )}

      {sectionTab === 'users' ? (
        <>
          {/* Created Name Banner (for instant sharing) */}
          {createdNotice && (
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                    تم تفعيل الدخول بالاسم للمستخدم: {createdNotice.name} ({createdNotice.roleLabel})
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 mt-0.5">
                    انسخ الرابط والاسم التالي وأرسله للمستخدم للدخول مباشرة بدون كلمة مرور أو بريد:
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreatedNotice(null)}
                  aria-label="إغلاق التنبيه"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 dark:bg-[#111113] border border-emerald-500/20 px-4 py-3 text-sm">
                <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">
                  الاسم للدخول:
                </span>
                <span className="text-base font-black text-slate-900 dark:text-[#F4F4F5]">
                  {createdNotice.name}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyCredentials()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition-colors cursor-pointer"
              >
                {copiedCreds ? (
                  <>
                    <Check className="h-4 w-4" />
                    <span>تم نسخ الرابط واسم الدخول</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    <span>نسخ الرابط واسم الدخول</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Metrics Grid */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
              <div className="text-xs font-semibold text-slate-500 dark:text-zinc-400">إجمالي المستخدمين</div>
              <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono-nums text-slate-900 dark:text-[#F4F4F5]">
                {members.length}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
              <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">مفعلين نشطين</div>
              <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono-nums text-emerald-600 dark:text-emerald-400">
                {members.filter((m) => m.active).length}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-4">
              <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">دخول بالاسم</div>
              <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono-nums text-amber-600 dark:text-amber-400">
                {nameUsersCount}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.04] p-4 flex items-start gap-3.5">
            <ShieldCheck className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
            <p className="text-sm text-slate-700 dark:text-zinc-200 leading-relaxed">
              البرنامج مغلق تماماً ولا يسمح لأي شخص غريب بالتسجيل أو الدخول. فقط حساب الأدمن والأسماء المعتمدة هنا أو دعوات Gmail المصرح بها يمكنها الدخول.
            </p>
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
          ) : members.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.01] p-12 text-center flex flex-col items-center justify-center gap-3">
              <div className="h-14 w-14 rounded-full bg-slate-100 dark:bg-white/[0.04] flex items-center justify-center">
                <Users className="h-6 w-6 text-slate-400 dark:text-zinc-500" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-[#F4F4F5]">
                لم تتم إضافة أسماء دخول بعد
              </h3>
              <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-sm">
                أضف أي مستخدم بالاسم فقط وحدد دوره وصلاحيات الأقسام (مدير، موظف تشغيل، محاسب، أو مُطّلع فقط).
              </p>
              <button
                type="button"
                onClick={openNewSheet}
                className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 transition-colors cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>إضافة اسم دخول جديد</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {members.map((m) => {
                const isPasswordAcct = m.authType === 'password';
                const roleKey = m.role || detectMatchingRole(m.permissions);
                return (
                  <div
                    key={m.id}
                    className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-5 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          dir={isPasswordAcct ? 'auto' : 'ltr'}
                          className="inline-flex items-center gap-1.5 text-slate-500 dark:text-zinc-400 truncate"
                        >
                          {isPasswordAcct ? (
                            <UserCheck className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                          ) : (
                            <Mail className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span className="truncate font-semibold">
                            {isPasswordAcct ? 'دخول بالاسم' : m.memberEmail}
                          </span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-400">
                            {ROLE_LABELS[roleKey]}
                          </span>
                          <span
                            className={`font-semibold ${
                              m.active
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-zinc-500'
                            }`}
                          >
                            {m.active ? 'مفعّل' : 'موقوف'}
                          </span>
                        </div>
                      </div>

                      <h3 className="mt-1.5 text-base font-bold text-slate-900 dark:text-[#F4F4F5]">
                        {m.memberName}
                      </h3>

                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                        {MODULE_LABELS.map((mod) => {
                          const level = m.permissions[mod.key];
                          return (
                            <div
                              key={mod.key}
                              className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-100 dark:border-white/[0.05] px-2.5 py-2"
                            >
                              <span className="text-slate-600 dark:text-zinc-400 truncate">
                                {mod.label}
                              </span>
                              <span
                                className={`font-semibold shrink-0 ${
                                  level === 'edit'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : level === 'view'
                                    ? 'text-sky-600 dark:text-sky-400'
                                    : 'text-slate-400 dark:text-zinc-600'
                                }`}
                              >
                                {PERM_LABEL[level]}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-white/[0.08] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(m)}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                          m.active
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-zinc-300'
                        }`}
                      >
                        {m.active ? (
                          <>
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>نشط (اضغط للإيقاف)</span>
                          </>
                        ) : (
                          <>
                            <UserX className="h-3.5 w-3.5" />
                            <span>موقوف (اضغط للتفعيل)</span>
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-1">
                        {isPasswordAcct && (
                          <button
                            type="button"
                            onClick={() => void handleCopyMemberLogin(m)}
                            title="نسخ رابط الدخول للمستخدم"
                            aria-label="نسخ رابط الدخول"
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                          >
                            {copiedMemberId === m.id ? (
                              <Check className="h-4 w-4 text-emerald-500" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditSheet(m)}
                          aria-label="تعديل الدور والصلاحيات"
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(m)}
                          aria-label="حذف المستخدم"
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* Security Alerts Tab */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-500 dark:text-zinc-400">
              يظهر هنا كل من حاول الدخول بكلمة مرور خاطئة أو بحساب غير مصرح له.
            </div>
            {loginAlerts.length > 0 && (
              <div className="flex items-center gap-2">
                {unreadAlertsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleMarkAllAlertsRead()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-700 dark:text-amber-400 hover:bg-amber-500/25 cursor-pointer"
                  >
                    <CheckCheck className="h-4 w-4" />
                    <span>تحديد الكل كمقروء</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleClearAllAlerts()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>مسح السجل</span>
                </button>
              </div>
            )}
          </div>

          {loadingAlerts ? (
            <div className="space-y-3">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="h-24 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] animate-pulse"
                />
              ))}
            </div>
          ) : loginAlerts.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.01] p-12 text-center flex flex-col items-center justify-center gap-3">
              <div className="h-14 w-14 rounded-full bg-emerald-500/10 flex items-center justify-center">
                <ShieldCheck className="h-6 w-6 text-emerald-500" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-[#F4F4F5]">
                لا توجد محاولات دخول غير مصرح بها
              </h3>
              <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-sm">
                عند حدوث أي محاولة دخول خاطئة أو غير مصرح بها على رابط البرنامج، ستظهر لك هنا فوراً مع إشعار تنبيهي.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {loginAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    !alert.read
                      ? 'border-rose-500/45 bg-rose-500/[0.06]'
                      : 'border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F]'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {!alert.read && (
                        <span className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                          محاولة جديدة
                        </span>
                      )}
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                        {alert.method === 'gmail' ? 'دخول بـ Gmail' : 'دخول بالاسم'}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                        {formatAlertTimestamp(alert.createdAt)}
                      </span>
                    </div>

                    <div className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5] break-all">
                      الاسم/الحساب المُدخل:{' '}
                      <span dir="auto" className="text-rose-600 dark:text-rose-400">
                        {alert.attemptedIdentity}
                      </span>
                    </div>

                    <div className="text-xs font-medium text-slate-600 dark:text-zinc-300">
                      السبب: {REASON_LABELS[alert.reason]}
                    </div>

                    {alert.userAgent && (
                      <div
                        dir="ltr"
                        className="text-[10px] font-mono-nums text-slate-400 dark:text-zinc-500 truncate max-w-xl text-right"
                      >
                        {alert.userAgent}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!alert.read && (
                      <button
                        type="button"
                        onClick={() => void handleMarkAlertRead(alert.id)}
                        className="min-h-[38px] inline-flex items-center gap-1 rounded-xl bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-700 dark:text-amber-400 hover:bg-amber-500/25 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>مقروء</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteAlert(alert.id)}
                      aria-label="حذف التنبيه"
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Name User & Role Sheet */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editing ? 'تعديل الاسم والدور والصلاحيات' : 'إضافة مستخدم بالاسم وتحديد الصلاحيات'}
      >
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          {formError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 text-sm text-rose-700 dark:text-rose-300 leading-relaxed">
              {formError}
            </div>
          )}

          {!editing && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#111113] border border-slate-200/70 dark:border-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setAuthType('password');
                  setFormError(null);
                }}
                className={`min-h-[42px] rounded-lg px-2.5 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  authType === 'password'
                    ? 'bg-amber-500 text-[#111113] shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400'
                }`}
              >
                <UserCheck className="h-3.5 w-3.5" />
                <span>دخول بالاسم فقط</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthType('gmail');
                  setFormError(null);
                }}
                className={`min-h-[42px] rounded-lg px-2.5 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  authType === 'gmail'
                    ? 'bg-amber-500 text-[#111113] shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400'
                }`}
              >
                <Mail className="h-3.5 w-3.5" />
                <span>بريد Gmail</span>
              </button>
            </div>
          )}

          {authType === 'password' ? (
            editing ? (
              <>
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] p-3 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-500 dark:text-zinc-400">
                      الاسم المسجل للدخول:
                    </span>
                    <span className="font-bold text-slate-900 dark:text-[#F4F4F5]">
                      {loginName || editing.memberName}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    يمكنك تعديل الاسم المعروض، الدور الوظيفي، الصلاحيات، أو إيقاف الدخول فوراً.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                    الاسم المعروض *
                  </label>
                  <input
                    type="text"
                    required
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    maxLength={LIMITS.DISPLAY_NAME_MAX}
                    placeholder="مثال: أحمد محمود"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                  الاسم للدخول *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={LIMITS.USERNAME_MAX}
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  dir="auto"
                  placeholder="مثال: أحمد محمود"
                  className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3.5 text-sm font-semibold text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  يكتب المستخدم هذا الاسم فقط للدخول مباشرة بدون كلمة مرور أو بريد (3 أحرف على الأقل)
                </p>
              </div>
            )
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                  بريد Gmail الخاص بالمستخدم *
                </label>
                <input
                  type="email"
                  required
                  disabled={!!editing}
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  maxLength={LIMITS.EMAIL_MAX}
                  dir="ltr"
                  placeholder="name@gmail.com"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm font-mono-nums text-slate-900 dark:text-[#F4F4F5] disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                  الاسم المعروض *
                </label>
                <input
                  type="text"
                  required
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  maxLength={LIMITS.DISPLAY_NAME_MAX}
                  placeholder="مثال: أحمد محمود"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111113] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>
            </>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300">
                <UserCog className="h-3.5 w-3.5 text-amber-500" />
                <span>تحديد الدور الوظيفي:</span>
              </span>
              {role === 'custom' && (
                <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                  {ROLE_LABELS.custom}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {ROLE_KEYS.map((rKey) => {
                const preset = ROLE_PRESETS[rKey];
                const selected = role === rKey;
                return (
                  <button
                    key={rKey}
                    type="button"
                    onClick={() => handleSelectRole(rKey)}
                    className={`rounded-xl border p-2.5 text-right transition-colors cursor-pointer ${
                      selected
                        ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/50 dark:bg-[#111113] text-slate-700 dark:text-zinc-300 hover:border-amber-500/40'
                    }`}
                  >
                    <div className="text-xs font-bold">{preset.label}</div>
                    <div className="text-[10px] opacity-80 mt-0.5 line-clamp-1">{preset.description}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
              تفاصيل الصلاحيات للأقسام:
            </span>
            {MODULE_LABELS.map((mod) => (
              <div
                key={mod.key}
                className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/50 dark:bg-[#111113] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <span className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
                  {mod.label}
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#1C1C1F]">
                  {(['none', 'view', 'edit'] as PermissionLevel[]).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => handleChangeModulePerm(mod.key, lvl)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        permissions[mod.key] === lvl
                          ? 'bg-amber-500 text-[#111113] font-bold shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400'
                      }`}
                    >
                      {PERM_LABEL[lvl]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Live Menu Preview for this role */}
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#111113] p-3 space-y-2">
            <div className="text-[11px] font-bold text-slate-600 dark:text-zinc-400">
              معاينة القائمة التي ستظهر للمستخدم عند الدخول:
            </div>
            {MODULE_LABELS.every((m) => permissions[m.key] === 'none') ? (
              <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                لا توجد أقسام متاحة — لن تظهر أي تبويبات للمستخدم.
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {MODULE_LABELS.filter((m) => permissions[m.key] !== 'none').map((m, idx) => (
                  <span key={m.key} className="inline-flex items-center gap-1.5">
                    {idx > 0 && <span aria-hidden="true" className="text-slate-400">·</span>}
                    <span className="font-semibold text-slate-800 dark:text-zinc-200">
                      {m.label}
                    </span>
                    <span
                      className={
                        permissions[m.key] === 'edit'
                          ? 'text-[11px] font-bold text-amber-600 dark:text-amber-400'
                          : 'text-[11px] font-bold text-sky-600 dark:text-sky-400'
                      }
                    >
                      ({permissions[m.key] === 'edit' ? 'تعديل' : 'اطلاع'})
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] p-3 cursor-pointer">
            <span className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
              السماح للمستخدم بالدخول حالياً
            </span>
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-5 w-5 accent-amber-500 rounded cursor-pointer"
            />
          </label>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[48px] rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-[#111113] hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'جاري التفعيل والحفظ...' : editing ? 'حفظ التعديلات' : 'تفعيل الدخول بالاسم'}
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
