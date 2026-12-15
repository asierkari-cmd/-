import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  CloudCheck,
  CloudUpload,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sun,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { AlertBannerModal } from './components/AlertBannerModal';
import { CalendarView } from './components/CalendarView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LedgerView } from './components/LedgerView';
import { MembersView } from './components/MembersView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsSheet } from './components/SettingsSheet';
import { SignInScreen } from './components/SignInScreen';
import { SubscriptionsView } from './components/SubscriptionsView';
import { WorkOrdersView } from './components/WorkOrdersView';
import { FirebaseProvider, useFirebase } from './contexts/FirebaseContext';
import {
  commitOfflineSafeWrite,
  db,
  flushOfflineCloudSync,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  ROLE_LABELS,
  type ActiveAlert,
  type CalendarReminder,
  type LedgerEntry,
  type LoginAlert,
  type SubscriptionItem,
  type TabKey,
  type WorkOrder,
  type WorkspaceMember,
} from './types';
import {
  exportWorkspaceBackup,
  parseWorkspaceBackup,
  restoreWorkspaceBackup,
} from './utils/backup';
import { formatArabicDateTime, parseLocalDateTime } from './utils/dates';
import { isValidLogoDataUrl } from './utils/imageCompress';
import { triggerMobileNotification } from './utils/notifications';

const ALL_TABS: {
  key: TabKey;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: 'orders', label: 'طلبات أمر الشغل', shortLabel: 'أوامر الشغل', icon: ClipboardList },
  { key: 'subscriptions', label: 'الاشتراكات والأكواد', shortLabel: 'الاشتراكات', icon: KeyRound },
  { key: 'ledger', label: 'مفكرة الحسابات', shortLabel: 'الحسابات', icon: BookOpen },
  { key: 'calendar', label: 'النتيجة والتنبيهات', shortLabel: 'النتيجة', icon: CalendarDays },
  { key: 'members', label: 'المستخدمين والأمان', shortLabel: 'المستخدمين', icon: Users },
];

const SECURITY_REASON_TEXT: Record<LoginAlert['reason'], string> = {
  wrong_credentials: 'محاولة دخول باسم غير مسجل أو بيانات خاطئة',
  unauthorized_gmail: 'حساب Gmail غير مصرح له بالدخول',
  suspended_account: 'اسم موقوف أو حساب محذوف',
};

function Workspace() {
  const {
    authReady,
    invitesLoaded,
    user,
    profile,
    availableWorkspaces,
    activeWorkspace,
    selectWorkspace,
    authError,
    signingIn,
    signInWithGoogle,
    signInWithName,
    logout,
    updateCurrency,
    updateWorkspaceName,
    updateWorkspaceLogo,
  } = useFirebase();

  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<TabKey>('orders');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [quickToast, setQuickToast] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem('munjiz_theme');
    return saved ? saved === 'dark' : true;
  });

  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionItem[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [reminders, setReminders] = useState<CalendarReminder[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loginAlerts, setLoginAlerts] = useState<LoginAlert[]>([]);

  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadingSubs, setLoadingSubs] = useState(true);
  const [loadingLedger, setLoadingLedger] = useState(true);
  const [loadingCalendar, setLoadingCalendar] = useState(true);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [loadingAlerts, setLoadingAlerts] = useState(true);

  const [pendingMap, setPendingMap] = useState<Record<string, boolean>>({});
  const [justSynced, setJustSynced] = useState(false);
  const [activeAlerts, setActiveAlerts] = useState<ActiveAlert[]>([]);
  const triggeredIdsRef = useRef<Set<string>>(new Set());
  const needsSyncBannerRef = useRef(false);

  useEffect(() => {
    let toastTimer: number | undefined;
    const onQuickSaved = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      setQuickToast(detail?.message || 'تم الحفظ السريع ✓');
      if (toastTimer !== undefined) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => setQuickToast(null), 2200);
    };
    window.addEventListener('munjiz:quick-saved', onQuickSaved);
    return () => {
      window.removeEventListener('munjiz:quick-saved', onQuickSaved);
      if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    };
  }, []);

  const handleManualSync = async () => {
    if (!isOnline || syncingNow) return;
    setSyncingNow(true);
    try {
      await flushOfflineCloudSync();
      setJustSynced(true);
      setQuickToast('تمت المزامنة مع السحابة بالكامل ✓');
      window.setTimeout(() => setQuickToast(null), 2200);
      window.setTimeout(() => setJustSynced(false), 3500);
    } finally {
      setSyncingNow(false);
    }
  };

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('munjiz_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('munjiz_theme', 'light');
    }
  }, [darkMode]);

  const workspaceId = activeWorkspace?.workspaceId ?? null;
  const uid = user?.uid ?? null;
  const perms = activeWorkspace?.permissions;
  const isWorkspaceOwner = activeWorkspace?.isOwner ?? false;
  const permOrders = perms?.orders ?? 'none';
  const permSubs = perms?.subscriptions ?? 'none';
  const permLedger = perms?.ledger ?? 'none';
  const permCalendar = perms?.calendar ?? 'none';
  const hasAnyPerms = Boolean(perms);

  const permittedTabs = useMemo(() => {
    if (!activeWorkspace) return [];
    return ALL_TABS.filter((tab) => {
      if (tab.key === 'members') return activeWorkspace.isOwner;
      return activeWorkspace.isOwner || activeWorkspace.permissions[tab.key] !== 'none';
    });
  }, [activeWorkspace]);

  useEffect(() => {
    if (permittedTabs.length === 0) return;
    if (!permittedTabs.some((t) => t.key === activeTab)) {
      setActiveTab(permittedTabs[0].key);
    }
  }, [permittedTabs, activeTab]);

  useEffect(() => {
    if (!authReady || !uid || !workspaceId || !hasAnyPerms) {
      setOrders([]);
      setSubscriptions([]);
      setLedgerEntries([]);
      setReminders([]);
      setMembers([]);
      setLoginAlerts([]);
      return;
    }

    const unsubs: (() => void)[] = [];
    const setPending = (key: string, pending: boolean) => {
      setPendingMap((prev) => (prev[key] === pending ? prev : { ...prev, [key]: pending }));
    };

    const isTransientTargetError = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err);
      return (
        msg.includes('offline') ||
        msg.includes('unavailable') ||
        msg.includes('Target ID already exists') ||
        msg.includes('already-exists')
      );
    };

    const isRevokedMemberPermissionError = (err: unknown): boolean => {
      if (isWorkspaceOwner) return false;
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : String(err);
      return code === 'permission-denied' || msg.toLowerCase().includes('permission');
    };

    if (isWorkspaceOwner || permOrders !== 'none') {
      setLoadingOrders(true);
      const path = `workspaces/${workspaceId}/workOrders`;
      const qOrders = query(
        collection(db, 'workspaces', workspaceId, 'workOrders'),
        where('workspaceId', '==', workspaceId),
        limit(200)
      );
      unsubs.push(
        onSnapshot(
          qOrders,
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<WorkOrder, 'id'>),
            }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setOrders(list);
            setPending('orders', snap.metadata.hasPendingWrites);
            setLoadingOrders(false);
          },
          (err) => {
            setLoadingOrders(false);
            if (isRevokedMemberPermissionError(err)) {
              setOrders([]);
              return;
            }
            if (isTransientTargetError(err)) {
              void getDocs(qOrders)
                .then((snap) => {
                  const list = snap.docs.map((d) => ({
                    id: d.id,
                    ...(d.data() as Omit<WorkOrder, 'id'>),
                  }));
                  list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
                  setOrders(list);
                })
                .catch(() => {});
              return;
            }
            handleFirestoreError(err, OperationType.LIST, path);
          }
        )
      );
    } else {
      setOrders([]);
      setLoadingOrders(false);
    }

    if (isWorkspaceOwner || permSubs !== 'none') {
      setLoadingSubs(true);
      const path = `workspaces/${workspaceId}/subscriptions`;
      const qSubs = query(
        collection(db, 'workspaces', workspaceId, 'subscriptions'),
        where('workspaceId', '==', workspaceId),
        limit(200)
      );
      unsubs.push(
        onSnapshot(
          qSubs,
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<SubscriptionItem, 'id'>),
            }));
            list.sort((a, b) => a.endDateTime.localeCompare(b.endDateTime));
            setSubscriptions(list);
            setPending('subscriptions', snap.metadata.hasPendingWrites);
            setLoadingSubs(false);
          },
          (err) => {
            setLoadingSubs(false);
            if (isRevokedMemberPermissionError(err)) {
              setSubscriptions([]);
              return;
            }
            if (isTransientTargetError(err)) {
              void getDocs(qSubs)
                .then((snap) => {
                  const list = snap.docs.map((d) => ({
                    id: d.id,
                    ...(d.data() as Omit<SubscriptionItem, 'id'>),
                  }));
                  list.sort((a, b) => a.endDateTime.localeCompare(b.endDateTime));
                  setSubscriptions(list);
                })
                .catch(() => {});
              return;
            }
            handleFirestoreError(err, OperationType.LIST, path);
          }
        )
      );
    } else {
      setSubscriptions([]);
      setLoadingSubs(false);
    }

    if (isWorkspaceOwner || permLedger !== 'none') {
      setLoadingLedger(true);
      const path = `workspaces/${workspaceId}/ledgerEntries`;
      const qLedger = query(
        collection(db, 'workspaces', workspaceId, 'ledgerEntries'),
        where('workspaceId', '==', workspaceId),
        limit(200)
      );
      unsubs.push(
        onSnapshot(
          qLedger,
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<LedgerEntry, 'id'>),
            }));
            list.sort((a, b) => b.entryDate.localeCompare(a.entryDate));
            setLedgerEntries(list);
            setPending('ledger', snap.metadata.hasPendingWrites);
            setLoadingLedger(false);
          },
          (err) => {
            setLoadingLedger(false);
            if (isRevokedMemberPermissionError(err)) {
              setLedgerEntries([]);
              return;
            }
            if (isTransientTargetError(err)) {
              void getDocs(qLedger)
                .then((snap) => {
                  const list = snap.docs.map((d) => ({
                    id: d.id,
                    ...(d.data() as Omit<LedgerEntry, 'id'>),
                  }));
                  list.sort((a, b) => b.entryDate.localeCompare(a.entryDate));
                  setLedgerEntries(list);
                })
                .catch(() => {});
              return;
            }
            handleFirestoreError(err, OperationType.LIST, path);
          }
        )
      );
    } else {
      setLedgerEntries([]);
      setLoadingLedger(false);
    }

    if (isWorkspaceOwner || permCalendar !== 'none') {
      setLoadingCalendar(true);
      const path = `workspaces/${workspaceId}/calendarReminders`;
      const qCal = query(
        collection(db, 'workspaces', workspaceId, 'calendarReminders'),
        where('workspaceId', '==', workspaceId),
        limit(200)
      );
      unsubs.push(
        onSnapshot(
          qCal,
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<CalendarReminder, 'id'>),
            }));
            list.sort((a, b) => a.targetDate.localeCompare(b.targetDate));
            setReminders(list);
            setPending('calendar', snap.metadata.hasPendingWrites);
            setLoadingCalendar(false);
          },
          (err) => {
            setLoadingCalendar(false);
            if (isRevokedMemberPermissionError(err)) {
              setReminders([]);
              return;
            }
            if (isTransientTargetError(err)) {
              void getDocs(qCal)
                .then((snap) => {
                  const list = snap.docs.map((d) => ({
                    id: d.id,
                    ...(d.data() as Omit<CalendarReminder, 'id'>),
                  }));
                  list.sort((a, b) => a.targetDate.localeCompare(b.targetDate));
                  setReminders(list);
                })
                .catch(() => {});
              return;
            }
            handleFirestoreError(err, OperationType.LIST, path);
          }
        )
      );
    } else {
      setReminders([]);
      setLoadingCalendar(false);
    }

    if (isWorkspaceOwner) {
      setLoadingMembers(true);
      const path = `workspaces/${workspaceId}/members`;
      const qMembers = query(
        collection(db, 'workspaces', workspaceId, 'members'),
        where('ownerId', '==', uid),
        limit(100)
      );
      unsubs.push(
        onSnapshot(
          qMembers,
          { includeMetadataChanges: true },
          (snap) => {
            setMembers(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkspaceMember, 'id'>) }))
            );
            setPending('members', snap.metadata.hasPendingWrites);
            setLoadingMembers(false);
          },
          (err) => {
            setLoadingMembers(false);
            if (isTransientTargetError(err)) {
              void getDocs(qMembers)
                .then((snap) => {
                  setMembers(
                    snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkspaceMember, 'id'>) }))
                  );
                })
                .catch(() => {});
              return;
            }
            handleFirestoreError(err, OperationType.LIST, path);
          }
        )
      );

      setLoadingAlerts(true);
      const qAlerts = query(
        collection(db, 'loginAlerts'),
        where('read', 'in', [true, false]),
        limit(100)
      );
      unsubs.push(
        onSnapshot(
          qAlerts,
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<LoginAlert, 'id'>),
            }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setLoginAlerts(list);
            setLoadingAlerts(false);

            for (const item of list) {
              if (!item.read && !triggeredIdsRef.current.has(`sec-${item.id}`)) {
                triggeredIdsRef.current.add(`sec-${item.id}`);
                const reasonText = SECURITY_REASON_TEXT[item.reason] || 'محاولة غير مصرح بها';
                const subtitle = `حاول شخص الدخول باستخدام (${item.attemptedIdentity}) — ${reasonText}`;
                void triggerMobileNotification(
                  'تنبيه أمني: محاولة دخول غير مصرح بها',
                  subtitle,
                  `sec-${item.id}`
                );
                setActiveAlerts((prev) => [
                  ...prev,
                  {
                    id: `sec-${item.id}`,
                    source: 'security',
                    title: 'محاولة دخول غير مصرح بها',
                    subtitle,
                    codeOrTime: `الحساب المُدخل: ${item.attemptedIdentity}`,
                  },
                ]);
              }
            }
          },
          (err) => {
            setLoadingAlerts(false);
            if (isTransientTargetError(err)) {
              void getDocs(qAlerts)
                .then((snap) => {
                  const list = snap.docs.map((d) => ({
                    id: d.id,
                    ...(d.data() as Omit<LoginAlert, 'id'>),
                  }));
                  list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
                  setLoginAlerts(list);
                })
                .catch(() => {});
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'loginAlerts');
          }
        )
      );
    } else {
      setMembers([]);
      setLoginAlerts([]);
      setLoadingMembers(false);
      setLoadingAlerts(false);
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, workspaceId, isWorkspaceOwner, hasAnyPerms, permOrders, permSubs, permLedger, permCalendar]);

  useEffect(() => {
    if (!uid || !workspaceId || !perms) return;
    const canEditSubs = isWorkspaceOwner || perms.subscriptions === 'edit';
    const canEditCal = isWorkspaceOwner || perms.calendar === 'edit';

    const checkAlerts = () => {
      const now = Date.now();

      for (const sub of subscriptions) {
        if (!sub.alertEnabled || sub.alertNotified) continue;
        if (triggeredIdsRef.current.has(`sub-${sub.id}`)) continue;
        const [dPart, tPart] = sub.endDateTime.split('T');
        if (!dPart || !tPart) continue;
        const endMs = parseLocalDateTime(dPart, tPart).getTime();
        const notifyAtMs = endMs - (sub.alertLeadMinutes || 0) * 60 * 1000;

        if (now >= notifyAtMs) {
          triggeredIdsRef.current.add(`sub-${sub.id}`);
          const body = `اشتراك "${sub.name}" (كود: ${sub.code}) — الموعد: ${formatArabicDateTime(
            sub.endDateTime
          )}`;
          void triggerMobileNotification(`تنبيه اشتراك: ${sub.name}`, body, `sub-${sub.id}`);
          setActiveAlerts((prev) => [
            ...prev,
            {
              id: `sub-${sub.id}`,
              source: 'subscription',
              title: sub.name,
              subtitle: `موعد الانتهاء: ${formatArabicDateTime(sub.endDateTime)}`,
              codeOrTime: `الكود: ${sub.code}`,
            },
          ]);
          if (canEditSubs) {
            void commitOfflineSafeWrite(
              updateDoc(doc(db, 'workspaces', workspaceId, 'subscriptions', sub.id), {
                alertNotified: true,
                updatedAt: serverTimestamp(),
              }),
              OperationType.UPDATE,
              `workspaces/${workspaceId}/subscriptions/${sub.id}`
            ).catch(() => {});
          }
        }
      }

      for (const rem of reminders) {
        if (!rem.alertEnabled || rem.alertNotified || rem.completed) continue;
        if (triggeredIdsRef.current.has(`cal-${rem.id}`)) continue;
        const targetMs = parseLocalDateTime(rem.targetDate, rem.targetTime).getTime();

        if (now >= targetMs) {
          triggeredIdsRef.current.add(`cal-${rem.id}`);
          const body = rem.details
            ? `${rem.title} — ${rem.details}`
            : `حان موعد التذكير: ${rem.title}`;
          void triggerMobileNotification(`تذكير اليوم: ${rem.title}`, body, `cal-${rem.id}`);
          setActiveAlerts((prev) => [
            ...prev,
            {
              id: `cal-${rem.id}`,
              source: 'calendar',
              title: rem.title,
              subtitle: rem.details || 'حان موعد التذكير المجدول في النتيجة.',
              codeOrTime: `${rem.targetDate} · ${rem.targetTime}`,
            },
          ]);
          if (canEditCal) {
            void commitOfflineSafeWrite(
              updateDoc(doc(db, 'workspaces', workspaceId, 'calendarReminders', rem.id), {
                alertNotified: true,
                updatedAt: serverTimestamp(),
              }),
              OperationType.UPDATE,
              `workspaces/${workspaceId}/calendarReminders/${rem.id}`
            ).catch(() => {});
          }
        }
      }
    };

    checkAlerts();
    const timer = window.setInterval(checkAlerts, 15000);
    return () => window.clearInterval(timer);
  }, [uid, workspaceId, isWorkspaceOwner, perms, subscriptions, reminders]);

  const hasPendingWrites = useMemo(
    () => Object.values(pendingMap).some(Boolean),
    [pendingMap]
  );

  // Flush offline queued writes immediately when internet connection returns
  useEffect(() => {
    if (!isOnline || hasPendingWrites) {
      needsSyncBannerRef.current = true;
      setJustSynced(false);
    }

    if (!isOnline || !uid || !workspaceId) return;

    let cancelled = false;
    let hideTimer: number | undefined;

    void flushOfflineCloudSync().then(() => {
      if (cancelled) return;
      if (needsSyncBannerRef.current && !hasPendingWrites) {
        needsSyncBannerRef.current = false;
        setJustSynced(true);
        hideTimer = window.setTimeout(() => {
          setJustSynced(false);
        }, 4000);
      }
    });

    return () => {
      cancelled = true;
      if (hideTimer !== undefined) {
        window.clearTimeout(hideTimer);
      }
    };
  }, [isOnline, hasPendingWrites, uid, workspaceId]);

  const upcomingCount = useMemo(() => {
    const activeSubs = subscriptions.filter((s) => s.alertEnabled && !s.alertNotified).length;
    const activeCals = reminders.filter((r) => r.alertEnabled && !r.completed && !r.alertNotified).length;
    return activeSubs + activeCals;
  }, [subscriptions, reminders]);

  const unreadSecurityAlertsCount = useMemo(
    () => loginAlerts.filter((a) => !a.read).length,
    [loginAlerts]
  );

  if (!authReady || (user && !activeWorkspace && !invitesLoaded)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#111113]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 rounded-full border-3 border-amber-500 border-t-transparent animate-spin" />
          <p className="text-sm font-semibold text-slate-600 dark:text-zinc-300">
            جاري التحقق من الصلاحيات...
          </p>
        </div>
      </div>
    );
  }

  if (!user || !activeWorkspace) {
    return (
      <SignInScreen
        onSignInGoogle={signInWithGoogle}
        onSignInName={signInWithName}
        signingIn={signingIn}
        authError={authError}
      />
    );
  }

  const currency = activeWorkspace.currency || profile?.currency || 'ج.م';
  const logoDataUrl = activeWorkspace.logoDataUrl || '';
  const hasCustomLogo = Boolean(logoDataUrl && isValidLogoDataUrl(logoDataUrl));
  const currentRoleLabel = activeWorkspace.isOwner
    ? 'مسؤول النظام'
    : ROLE_LABELS[activeWorkspace.role || 'custom'];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#111113] text-slate-900 dark:text-[#F4F4F5] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (280px) */}
      <aside className="hidden lg:flex lg:w-[280px] lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 border-l border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#141417] px-4 py-5 justify-between z-30">
        <div className="space-y-5">
          <div className="px-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {hasCustomLogo && (
                <div className="h-9 w-9 rounded-xl bg-[#1C1C1F] border border-amber-500/35 flex items-center justify-center overflow-hidden p-1 shrink-0">
                  <img
                    src={logoDataUrl}
                    alt="شعار البرنامج"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-contain rounded-lg"
                  />
                </div>
              )}
              <span className="text-xl font-black font-display text-amber-600 dark:text-amber-500 tracking-tight truncate">
                مُنجز
              </span>
            </div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 shrink-0">
              {isOnline ? (hasPendingWrites ? 'جاري الرفع' : 'متزامن') : 'بدون نت'}
            </span>
          </div>

          {availableWorkspaces.length > 1 && (
            <div className="px-1">
              <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1.5 px-1">
                مساحة العمل النشطة
              </label>
              <select
                value={activeWorkspace.workspaceId}
                onChange={(e) => selectWorkspace(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#1C1C1F] px-3 text-xs font-semibold text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
              >
                {availableWorkspaces.map((ws) => (
                  <option key={ws.workspaceId} value={ws.workspaceId}>
                    {ws.isOwner ? `مساحتي: ${ws.workspaceName}` : `مشترك: ${ws.workspaceName}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-2">
            <div className="px-2.5 flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-zinc-400">
              <span>القائمة الرئيسية</span>
              <span className="text-amber-600 dark:text-amber-400">{currentRoleLabel}</span>
            </div>

            <nav className="space-y-1.5">
              {permittedTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.key;
                const showSecBadge = tab.key === 'members' && unreadSecurityAlertsCount > 0;
                const modPerm =
                  tab.key === 'members'
                    ? null
                    : activeWorkspace.isOwner
                    ? null
                    : activeWorkspace.permissions[tab.key];
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`w-full min-h-[48px] flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-amber-500 text-[#111113] font-bold shadow-sm'
                        : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="h-5 w-5 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                    </span>
                    {showSecBadge ? (
                      <span className="rounded-md bg-rose-600 px-1.5 py-0.5 text-[10px] font-mono-nums font-bold text-white shrink-0">
                        {unreadSecurityAlertsCount}
                      </span>
                    ) : modPerm ? (
                      <span
                        className={`text-[11px] font-bold shrink-0 ${
                          isActive
                            ? 'text-[#111113]/80'
                            : modPerm === 'edit'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-sky-600 dark:text-sky-400'
                        }`}
                      >
                        {modPerm === 'edit' ? 'تعديل' : 'اطلاع'}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="space-y-2 pt-4 border-t border-slate-100 dark:border-white/[0.08]">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="w-full min-h-[46px] flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Settings className="h-4 w-4 text-amber-600 dark:text-amber-500 shrink-0" />
              <span className="truncate">{profile?.displayName || 'الإعدادات'}</span>
            </span>
            <span className="text-[11px] font-medium text-slate-400 dark:text-zinc-500 shrink-0">
              الإعدادات
            </span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full min-h-[42px] flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 lg:pr-[280px] flex flex-col min-h-screen">
        {/* Android Material 3 Top App Bar (56px) */}
        <header className="lg:hidden sticky top-0 z-30 h-14 px-3 bg-white/95 dark:bg-[#111113]/95 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2 pt-safe">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="فتح القائمة الجانبية"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] active:scale-95 transition-transform cursor-pointer shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            {hasCustomLogo && (
              <div className="h-8 w-8 rounded-lg bg-[#1C1C1F] border border-amber-500/35 flex items-center justify-center overflow-hidden p-0.5 shrink-0">
                <img
                  src={logoDataUrl}
                  alt="شعار البرنامج"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain rounded-md"
                />
              </div>
            )}
            <span className="text-lg font-black font-display text-amber-600 dark:text-amber-500 whitespace-nowrap shrink-0">
              مُنجز
            </span>
            {availableWorkspaces.length > 1 && (
              <select
                value={activeWorkspace.workspaceId}
                onChange={(e) => selectWorkspace(e.target.value)}
                aria-label="تبديل مساحة العمل"
                className="max-w-[130px] min-h-[34px] rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#1C1C1F] px-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 truncate"
              >
                {availableWorkspaces.map((ws) => (
                  <option key={ws.workspaceId} value={ws.workspaceId}>
                    {ws.isOwner ? 'مساحتي' : ws.workspaceName}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isWorkspaceOwner && unreadSecurityAlertsCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('members')}
                aria-label="تنبيهات الأمان"
                className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-rose-500 hover:bg-rose-500/10 cursor-pointer"
              >
                <ShieldAlert className="h-5 w-5" />
                <span className="absolute top-2 left-2 text-[10px] font-mono-nums font-bold text-rose-500">
                  {unreadSecurityAlertsCount}
                </span>
              </button>
            )}
            {permittedTabs.some((t) => t.key === 'calendar') && (
              <button
                type="button"
                onClick={() => setActiveTab('calendar')}
                aria-label="التنبيهات القادمة"
                className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <Bell className="h-5 w-5" />
                {upcomingCount > 0 && (
                  <span className="absolute top-2 left-2 text-[10px] font-mono-nums font-bold text-amber-600 dark:text-amber-500">
                    {upcomingCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="الإعدادات"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-12 space-y-5">
          {isWorkspaceOwner && unreadSecurityAlertsCount > 0 && activeTab !== 'members' && (
            <button
              type="button"
              onClick={() => setActiveTab('members')}
              className="w-full flex items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-right hover:bg-rose-500/15 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 font-bold text-rose-700 dark:text-rose-300">
                <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0" />
                <span>
                  تنبيه أمني: تم رصد {unreadSecurityAlertsCount} محاولة دخول غير مصرح بها على البرنامج
                </span>
              </span>
              <span className="font-bold text-rose-600 dark:text-rose-400 shrink-0">
                عرض التفاصيل
              </span>
            </button>
          )}

          {(!isOnline || hasPendingWrites || justSynced || !isWorkspaceOwner) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-zinc-300">
                {!isOnline ? (
                  <>
                    <WifiOff className="h-4 w-4 text-amber-500 shrink-0" />
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      وضع عدم الاتصال — كل إضافاتك وتعديلاتك محفوظة محلياً وسترتفع تلقائياً فور عودة النت
                    </span>
                  </>
                ) : hasPendingWrites ? (
                  <>
                    <CloudUpload className="h-4 w-4 text-amber-500 shrink-0" />
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      جاري مزامنة التغييرات الجديدة مع السحابة...
                    </span>
                  </>
                ) : justSynced ? (
                  <>
                    <CloudCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      تمت مزامنة جميع البيانات الجديدة مع السحابة بنجاح
                    </span>
                  </>
                ) : (
                  <>
                    <CloudCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span>
                      {activeWorkspace.workspaceName} · الدور:{' '}
                      <strong className="text-amber-600 dark:text-amber-400">
                        {currentRoleLabel}
                      </strong>
                    </span>
                  </>
                )}
              </div>

              {isOnline && (
                <button
                  type="button"
                  onClick={() => void handleManualSync()}
                  disabled={syncingNow}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 hover:bg-amber-500/25 disabled:opacity-60 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`h-3 w-3 ${syncingNow ? 'animate-spin' : ''}`} />
                  <span>{syncingNow ? 'جاري المزامنة...' : 'مزامنة الآن'}</span>
                </button>
              )}
            </div>
          )}

          {permittedTabs.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#1C1C1F] p-10 text-center">
              <ShieldAlert className="mx-auto h-10 w-10 text-amber-500" />
              <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-[#F4F4F5]">
                لا توجد صلاحيات مفعّلة في هذه المساحة
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
                تواصل مع الأدمن لمنح حسابك صلاحية الاطلاع على الأقسام المطلوبة.
              </p>
            </div>
          ) : (
            <>
              {activeTab === 'orders' && (
                <WorkOrdersView
                  workspaceId={activeWorkspace.workspaceId}
                  uid={user.uid}
                  canEdit={isWorkspaceOwner || activeWorkspace.permissions.orders === 'edit'}
                  currency={currency}
                  orders={orders}
                  loading={loadingOrders}
                />
              )}

              {activeTab === 'subscriptions' && (
                <SubscriptionsView
                  workspaceId={activeWorkspace.workspaceId}
                  uid={user.uid}
                  canEdit={isWorkspaceOwner || activeWorkspace.permissions.subscriptions === 'edit'}
                  subscriptions={subscriptions}
                  loading={loadingSubs}
                />
              )}

              {activeTab === 'ledger' && (
                <LedgerView
                  workspaceId={activeWorkspace.workspaceId}
                  uid={user.uid}
                  canEdit={isWorkspaceOwner || activeWorkspace.permissions.ledger === 'edit'}
                  currency={currency}
                  entries={ledgerEntries}
                  loading={loadingLedger}
                />
              )}

              {activeTab === 'calendar' && (
                <CalendarView
                  workspaceId={activeWorkspace.workspaceId}
                  uid={user.uid}
                  canEdit={isWorkspaceOwner || activeWorkspace.permissions.calendar === 'edit'}
                  reminders={reminders}
                  loading={loadingCalendar}
                />
              )}

              {activeTab === 'members' && isWorkspaceOwner && (
                <MembersView
                  workspaceId={activeWorkspace.workspaceId}
                  workspaceName={activeWorkspace.workspaceName}
                  workspaceCurrency={currency}
                  ownerId={user.uid}
                  ownerEmail={user.email || ''}
                  members={members}
                  loading={loadingMembers}
                  loginAlerts={loginAlerts}
                  loadingAlerts={loadingAlerts}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Android Material 3 Navigation Drawer */}
      {drawerOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex justify-start bg-black/65 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside
            aria-label="قائمة النظام"
            className="w-[82vw] max-w-[320px] h-full bg-white dark:bg-[#161619] border-l border-slate-200 dark:border-white/[0.08] flex flex-col justify-between p-4 pt-safe pb-safe shadow-2xl overflow-y-auto"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.08]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-10 w-10 rounded-2xl bg-[#1C1C1F] border border-amber-500/40 flex items-center justify-center overflow-hidden p-1 shrink-0">
                    {hasCustomLogo ? (
                      <img
                        src={logoDataUrl}
                        alt="شعار البرنامج"
                        className="h-full w-full object-contain rounded-xl"
                      />
                    ) : (
                      <span className="text-xs font-black text-amber-500">مُنجز</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-black text-slate-900 dark:text-[#F4F4F5] truncate">
                      {activeWorkspace.workspaceName}
                    </div>
                    <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 truncate">
                      {profile?.displayName || 'مستخدم'} · {currentRoleLabel}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="إغلاق القائمة"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Sync status pill inside Android drawer */}
              <div className="rounded-2xl bg-slate-50 dark:bg-[#111113] border border-slate-200/70 dark:border-white/[0.06] p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  {!isOnline ? (
                    <WifiOff className="h-4 w-4 text-amber-500 shrink-0" />
                  ) : hasPendingWrites ? (
                    <CloudUpload className="h-4 w-4 text-amber-500 shrink-0" />
                  ) : (
                    <CloudCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                  )}
                  <span className="font-semibold text-slate-700 dark:text-zinc-200">
                    {!isOnline
                      ? 'حفظ محلي (بدون نت)'
                      : hasPendingWrites
                      ? 'جاري المزامنة...'
                      : 'متزامن مع الحسابات'}
                  </span>
                </div>
                {isOnline && (
                  <button
                    type="button"
                    onClick={() => void handleManualSync()}
                    disabled={syncingNow}
                    className="rounded-xl bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 cursor-pointer"
                  >
                    {syncingNow ? '...' : 'مزامنة'}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <div className="px-2 flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-zinc-400">
                  <span>الأقسام المتاحة حسب صلاحيتك</span>
                </div>

                <nav className="space-y-1.5">
                  {permittedTabs.map((tab) => {
                    const Icon = tab.icon;
                    const isActive = activeTab === tab.key;
                    const showSecBadge = tab.key === 'members' && unreadSecurityAlertsCount > 0;
                    const modPerm =
                      tab.key === 'members'
                        ? null
                        : activeWorkspace.isOwner
                        ? null
                        : activeWorkspace.permissions[tab.key];
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => {
                          setActiveTab(tab.key);
                          setDrawerOpen(false);
                        }}
                        className={`w-full min-h-[48px] flex items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-sm font-bold active:scale-[0.98] transition-all cursor-pointer ${
                          isActive
                            ? 'bg-amber-500 text-[#111113] shadow-sm'
                            : 'text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <Icon className="h-5 w-5 shrink-0" />
                          <span className="truncate">{tab.label}</span>
                        </span>
                        {showSecBadge ? (
                          <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-mono-nums font-bold text-white">
                            {unreadSecurityAlertsCount}
                          </span>
                        ) : modPerm ? (
                          <span
                            className={`text-[11px] font-bold shrink-0 ${
                              isActive
                                ? 'text-[#111113]/80'
                                : modPerm === 'edit'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-sky-600 dark:text-sky-400'
                            }`}
                          >
                            {modPerm === 'edit' ? 'تعديل' : 'اطلاع'}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>

            <div className="space-y-2 pt-4 border-t border-slate-100 dark:border-white/[0.08]">
              <PWAInstallButton />

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="w-full min-h-[44px] flex items-center justify-between rounded-2xl px-4 py-2 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  {darkMode ? <Sun className="h-4 w-4 text-amber-500" /> : <Moon className="h-4 w-4" />}
                  <span>{darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setSettingsOpen(true);
                }}
                className="w-full min-h-[44px] flex items-center gap-2.5 rounded-2xl px-4 py-2 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
              >
                <Settings className="h-4 w-4 text-amber-500" />
                <span>الإعدادات والنسخة الاحتياطية</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  void logout();
                }}
                className="w-full min-h-[44px] flex items-center gap-2.5 rounded-2xl px-4 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Fixed Android Material 3 Bottom Navigation Bar */}
      {permittedTabs.length > 0 && (
        <nav
          aria-label="التنقل الرئيسي"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#161619]/95 backdrop-blur-md border-t border-slate-200 dark:border-white/[0.08] pb-safe"
        >
          <div
            className={`grid items-center h-16 px-1 ${
              permittedTabs.length === 1
                ? 'grid-cols-1'
                : permittedTabs.length === 2
                ? 'grid-cols-2'
                : permittedTabs.length === 3
                ? 'grid-cols-3'
                : permittedTabs.length === 4
                ? 'grid-cols-4'
                : 'grid-cols-5'
            }`}
          >
            {permittedTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.key;
              const showSecBadge = tab.key === 'members' && unreadSecurityAlertsCount > 0;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`relative min-h-[52px] flex flex-col items-center justify-center gap-1 active:scale-95 transition-transform cursor-pointer ${
                    isActive
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'
                  }`}
                >
                  <span
                    className={`inline-flex items-center justify-center rounded-full px-4 py-1 transition-colors ${
                      isActive ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400' : ''
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  {showSecBadge && (
                    <span className="absolute top-1 right-1/4 rounded-full bg-rose-600 px-1.5 text-[9px] font-mono-nums font-bold text-white">
                      {unreadSecurityAlertsCount}
                    </span>
                  )}
                  <span
                    className={`text-[10px] tracking-tight whitespace-nowrap truncate max-w-full px-1 ${
                      isActive ? 'font-extrabold' : 'font-semibold'
                    }`}
                  >
                    {tab.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Android Material 3 Quick-Save Snackbar */}
      {quickToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-[#1C1C1F] dark:bg-zinc-100 text-white dark:text-[#111113] border border-white/10 dark:border-black/10 px-4 py-2.5 text-xs font-bold shadow-2xl whitespace-nowrap"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{quickToast}</span>
        </div>
      )}

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        displayName={profile?.displayName || user.displayName || 'المستخدم'}
        email={
          user.email?.endsWith('@users.munjiz.app')
            ? 'دخول بالاسم فقط'
            : profile?.email || user.email || ''
        }
        roleLabel={currentRoleLabel}
        permissions={activeWorkspace.permissions}
        workspaceName={activeWorkspace.workspaceName}
        isWorkspaceOwner={isWorkspaceOwner}
        onUpdateWorkspaceName={updateWorkspaceName}
        logoDataUrl={logoDataUrl}
        onUpdateLogo={updateWorkspaceLogo}
        currency={currency}
        onUpdateCurrency={updateCurrency}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onLogout={logout}
        ordersCount={orders.length}
        subscriptionsCount={subscriptions.length}
        ledgerCount={ledgerEntries.length}
        remindersCount={reminders.length}
        canRestoreAny={
          isWorkspaceOwner ||
          activeWorkspace.permissions.orders === 'edit' ||
          activeWorkspace.permissions.subscriptions === 'edit' ||
          activeWorkspace.permissions.ledger === 'edit' ||
          activeWorkspace.permissions.calendar === 'edit'
        }
        onExportBackup={() =>
          exportWorkspaceBackup({
            workspaceName: activeWorkspace.workspaceName,
            currency,
            orders,
            subscriptions,
            ledgerEntries,
            reminders,
          })
        }
        onRestoreBackup={async (file) => {
          const text = await file.text();
          const parsed = parseWorkspaceBackup(text);
          return restoreWorkspaceBackup({
            workspaceId: activeWorkspace.workspaceId,
            uid: user.uid,
            backup: parsed,
            isOwner: isWorkspaceOwner,
            permissions: activeWorkspace.permissions,
            existingOrderIds: new Set(orders.map((o) => o.id)),
            existingSubIds: new Set(subscriptions.map((s) => s.id)),
            existingLedgerIds: new Set(ledgerEntries.map((l) => l.id)),
            existingReminderIds: new Set(reminders.map((r) => r.id)),
          });
        }}
      />

      <AlertBannerModal
        alerts={activeAlerts}
        onDismiss={(id) => setActiveAlerts((prev) => prev.filter((a) => a.id !== id))}
        onNavigate={(tab) => setActiveTab(tab)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <Workspace />
      </FirebaseProvider>
    </ErrorBoundary>
  );
}
