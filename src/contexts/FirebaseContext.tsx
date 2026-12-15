import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  auth,
  commitOfflineSafeWrite,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  recordUnauthorizedLoginAttempt,
} from '../firebase';
import {
  ADMIN_EMAIL,
  LIMITS,
  nameToCredentials,
  PASSWORD_USER_DOMAIN,
  type ActiveWorkspaceContext,
  type PermissionsMap,
  type UserProfile,
  type WorkspaceDoc,
  type WorkspaceInvite,
} from '../types';

const FULL_PERMISSIONS: PermissionsMap = {
  orders: 'edit',
  subscriptions: 'edit',
  ledger: 'edit',
  calendar: 'edit',
};

const BRAND_LOGO_CACHE_KEY = 'munjiz_brand_logo';
const BRAND_NAME_CACHE_KEY = 'munjiz_brand_name';

export function getCachedBrandLogo(): string {
  try {
    return localStorage.getItem(BRAND_LOGO_CACHE_KEY) || '';
  } catch {
    return '';
  }
}

export function getCachedBrandName(): string {
  try {
    return localStorage.getItem(BRAND_NAME_CACHE_KEY) || '';
  } catch {
    return '';
  }
}

function isPasswordAuthUser(user: User): boolean {
  const email = (user.email || '').toLowerCase();
  return email.endsWith(`@${PASSWORD_USER_DOMAIN}`) || !user.emailVerified;
}

function isSystemAdminUser(user: User): boolean {
  const email = (user.email || '').trim().toLowerCase();
  return !isPasswordAuthUser(user) && user.emailVerified && email === ADMIN_EMAIL;
}

interface FirebaseContextValue {
  authReady: boolean;
  invitesLoaded: boolean;
  user: User | null;
  profile: UserProfile | null;
  ownWorkspace: WorkspaceDoc | null;
  invites: WorkspaceInvite[];
  availableWorkspaces: ActiveWorkspaceContext[];
  activeWorkspace: ActiveWorkspaceContext | null;
  selectWorkspace: (workspaceId: string) => void;
  authError: string | null;
  signingIn: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithName: (name: string) => Promise<void>;
  logout: () => Promise<void>;
  updateCurrency: (currency: string) => Promise<void>;
  updateWorkspaceName: (name: string) => Promise<void>;
  updateWorkspaceLogo: (logoDataUrl: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function readCachedJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeCachedJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota errors
  }
}

async function migrateLegacyUserCollectionsIfNeeded(uid: string): Promise<void> {
  const flagKey = `munjiz_migrated_v2_${uid}`;
  if (localStorage.getItem(flagKey) === '1' || !navigator.onLine) return;

  const mappings = [
    { legacy: 'workOrders', target: 'workOrders' },
    { legacy: 'subscriptions', target: 'subscriptions' },
    { legacy: 'ledgerEntries', target: 'ledgerEntries' },
    { legacy: 'calendarReminders', target: 'calendarReminders' },
  ] as const;

  try {
    for (const m of mappings) {
      const legacyCol = collection(db, 'users', uid, m.legacy);
      const snap = await getDocs(query(legacyCol, where('ownerId', '==', uid), limit(50)));
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        const targetRef = doc(db, 'workspaces', uid, m.target, docSnap.id);
        await setDoc(targetRef, {
          ...data,
          workspaceId: uid,
          ownerId: uid,
          createdAt: data.createdAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await deleteDoc(docSnap.ref);
      }
    }
    localStorage.setItem(flagKey, '1');
  } catch {
    // Retry silently next session if offline or interrupted
  }
}

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [invitesLoaded, setInvitesLoaded] = useState(false);
  const [invitesVerifiedFromServer, setInvitesVerifiedFromServer] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [ownWorkspace, setOwnWorkspace] = useState<WorkspaceDoc | null>(null);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [sharedWorkspaceMeta, setSharedWorkspaceMeta] = useState<Record<string, WorkspaceDoc>>({});
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(() => {
    return localStorage.getItem('munjiz_active_workspace') || '';
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const pendingRejectionErrorRef = useRef<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);

      if (nextUser) {
        setAuthError(null);
        const isAdmin = isSystemAdminUser(nextUser);
        const cachedInvites = readCachedJson<WorkspaceInvite[]>(`munjiz_invites_${nextUser.uid}`);
        if (cachedInvites) {
          setInvites(cachedInvites);
          setInvitesLoaded(true);
        } else {
          setInvitesLoaded(false);
        }
        setInvitesVerifiedFromServer(false);

        const safeName = (
          nextUser.displayName ||
          nextUser.email?.split('@')[0] ||
          'مستخدم'
        )
          .trim()
          .slice(0, LIMITS.DISPLAY_NAME_MAX);
        const safeEmail = (nextUser.email || 'user@example.com').trim().toLowerCase().slice(0, 160);

        // Non-admin users (including username/password staff AND any non-admin Gmail)
        // NEVER get a personal workspace — they can ONLY access workspaces explicitly assigned by Admin.
        if (!isAdmin) {
          setOwnWorkspace(null);
          setProfile({
            uid: nextUser.uid,
            displayName: safeName,
            email: safeEmail,
            currency: 'ج.م',
          });
          setAuthReady(true);
          return;
        }

        const cachedProfile = readCachedJson<UserProfile>(`munjiz_profile_${nextUser.uid}`);
        const cachedWorkspace = readCachedJson<WorkspaceDoc>(`munjiz_workspace_${nextUser.uid}`);

        const initialProfile: UserProfile = cachedProfile || {
          uid: nextUser.uid,
          displayName: safeName,
          email: safeEmail,
          currency: 'ج.م',
        };
        const initialWorkspace: WorkspaceDoc = cachedWorkspace || {
          id: nextUser.uid,
          ownerId: nextUser.uid,
          ownerEmail: safeEmail,
          name: `إدارة ${safeName}`,
          currency: initialProfile.currency || 'ج.م',
          logoDataUrl: '',
        };

        setProfile(initialProfile);
        setOwnWorkspace(initialWorkspace);

        if ((cachedProfile && cachedWorkspace) || !navigator.onLine) {
          setAuthReady(true);
        }

        if (!navigator.onLine) {
          return;
        }

        const userPath = `users/${nextUser.uid}`;
        try {
          const userRef = doc(db, 'users', nextUser.uid);
          const snap = await getDoc(userRef);
          if (snap.exists()) {
            const p = snap.data() as UserProfile;
            setProfile(p);
            writeCachedJson(`munjiz_profile_${nextUser.uid}`, p);
          } else {
            const newProfile: UserProfile = {
              uid: nextUser.uid,
              displayName: safeName,
              email: safeEmail,
              currency: 'ج.م',
            };
            setProfile(newProfile);
            writeCachedJson(`munjiz_profile_${nextUser.uid}`, newProfile);
            await commitOfflineSafeWrite(
              setDoc(userRef, {
                ...newProfile,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              }),
              OperationType.CREATE,
              userPath
            );
          }

          const wsRef = doc(db, 'workspaces', nextUser.uid);
          const wsSnap = await getDoc(wsRef);
          if (wsSnap.exists()) {
            const wsData = { id: wsSnap.id, ...(wsSnap.data() as Omit<WorkspaceDoc, 'id'>) };
            setOwnWorkspace(wsData);
            writeCachedJson(`munjiz_workspace_${nextUser.uid}`, wsData);
          } else {
            const defaultWs: WorkspaceDoc = {
              id: nextUser.uid,
              ownerId: nextUser.uid,
              ownerEmail: safeEmail,
              name: `إدارة ${safeName}`,
              currency: 'ج.م',
              logoDataUrl: '',
            };
            setOwnWorkspace(defaultWs);
            writeCachedJson(`munjiz_workspace_${nextUser.uid}`, defaultWs);
            await commitOfflineSafeWrite(
              setDoc(wsRef, {
                ownerId: nextUser.uid,
                ownerEmail: safeEmail,
                name: defaultWs.name,
                currency: defaultWs.currency,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              }),
              OperationType.CREATE,
              `workspaces/${nextUser.uid}`
            );
          }

          void migrateLegacyUserCollectionsIfNeeded(nextUser.uid);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('permission')) {
            handleFirestoreError(err, OperationType.GET, userPath);
          }
        }
      } else {
        setProfile(null);
        setOwnWorkspace(null);
        setInvites([]);
        setSharedWorkspaceMeta({});
        setInvitesLoaded(false);
        setInvitesVerifiedFromServer(false);

        if (pendingRejectionErrorRef.current) {
          setAuthError(pendingRejectionErrorRef.current);
          pendingRejectionErrorRef.current = null;
        }
      }

      setAuthReady(true);
    });

    return unsubscribe;
  }, []);

  // Listen to shared workspace invites (by verified Gmail OR unforgeable memberUid)
  useEffect(() => {
    const uid = user?.uid;
    if (!authReady || !uid || !user) return;

    const isPasswordUser = isPasswordAuthUser(user);
    const email = user.email?.trim().toLowerCase() || '';
    if (!isPasswordUser && !email) return;

    const invitesPath = 'workspaceInvites';
    const q = isPasswordUser
      ? query(
          collection(db, invitesPath),
          where('memberUid', '==', uid),
          where('active', '==', true),
          limit(25)
        )
      : query(
          collection(db, invitesPath),
          where('memberEmail', '==', email),
          where('active', '==', true),
          limit(25)
        );

    const unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WorkspaceInvite, 'id'>),
        }));
        setInvites(list);
        const hasServerOrData =
          list.length > 0 ||
          !snap.metadata.fromCache ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if (hasServerOrData) {
          setInvitesLoaded(true);
        }
        if (!snap.metadata.fromCache) {
          setInvitesVerifiedFromServer(true);
        }
        writeCachedJson(`munjiz_invites_${uid}`, list);
      },
      (err) => {
        setInvitesLoaded(true);
        const msg = err instanceof Error ? err.message : String(err);
        if (
          !msg.includes('offline') &&
          !msg.includes('unavailable') &&
          !msg.includes('Target ID already exists') &&
          !msg.includes('already-exists')
        ) {
          handleFirestoreError(err, OperationType.LIST, invitesPath);
        }
      }
    );

    return unsub;
  }, [authReady, user]);

  // Strictly block & log any unauthorized user (uninvited Gmail or suspended/deleted account)
  useEffect(() => {
    if (!authReady || !user || !invitesVerifiedFromServer) return;
    if (isSystemAdminUser(user)) return;
    if (invites.length > 0) return;

    const isPasswordUser = isPasswordAuthUser(user);
    const email = (user.email || '').trim().toLowerCase();
    const attemptedIdentity = isPasswordUser
      ? user.displayName || 'اسم موقوف'
      : email || user.uid;
    const rejectionMessage = isPasswordUser
      ? 'هذا الاسم موقوف أو غير مصرح له بالدخول حالياً. تم إبلاغ الإدارة بهذه المحاولة.'
      : 'غير مصرح لهذا البريد الإلكتروني بالدخول إلى البرنامج. تم إرسال إشعار لمسؤول النظام.';

    pendingRejectionErrorRef.current = rejectionMessage;
    setAuthError(rejectionMessage);

    void recordUnauthorizedLoginAttempt({
      attemptedIdentity,
      method: isPasswordUser ? 'password' : 'gmail',
      reason: isPasswordUser ? 'suspended_account' : 'unauthorized_gmail',
    }).finally(() => {
      void signOut(auth);
    });
  }, [authReady, user, invitesVerifiedFromServer, invites.length]);

  // Listen to live workspace metadata (name, currency, logoDataUrl) for invited workspaces
  const inviteWorkspaceIdsKey = useMemo(
    () =>
      Array.from(new Set(invites.map((i) => i.workspaceId)))
        .sort()
        .join(','),
    [invites]
  );

  useEffect(() => {
    if (!authReady || !user || !inviteWorkspaceIdsKey) return;
    const ids = inviteWorkspaceIdsKey.split(',').filter((id) => id && id !== user.uid);
    if (ids.length === 0) return;

    const unsubs = ids.map((wsId) =>
      onSnapshot(
        doc(db, 'workspaces', wsId),
        { includeMetadataChanges: true },
        (snap) => {
          if (snap.exists()) {
            const wsData = { id: snap.id, ...(snap.data() as Omit<WorkspaceDoc, 'id'>) };
            setSharedWorkspaceMeta((prev) => ({ ...prev, [wsId]: wsData }));
            writeCachedJson(`munjiz_shared_ws_${wsId}`, wsData);
          }
        },
        () => {
          const cached = readCachedJson<WorkspaceDoc>(`munjiz_shared_ws_${wsId}`);
          if (cached) {
            setSharedWorkspaceMeta((prev) => ({ ...prev, [wsId]: cached }));
          }
        }
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, user, inviteWorkspaceIdsKey]);

  const availableWorkspaces = useMemo<ActiveWorkspaceContext[]>(() => {
    if (!user) return [];
    const list: ActiveWorkspaceContext[] = [];
    const isAdmin = isSystemAdminUser(user);

    if (isAdmin) {
      const ownCurrency = ownWorkspace?.currency || profile?.currency || 'ج.م';
      const ownName = ownWorkspace?.name || `إدارة ${profile?.displayName || 'عملي'}`;

      list.push({
        workspaceId: user.uid,
        workspaceName: ownName,
        ownerEmail: (user.email || '').toLowerCase(),
        isOwner: true,
        currency: ownCurrency,
        logoDataUrl: ownWorkspace?.logoDataUrl || '',
        role: 'manager',
        permissions: FULL_PERMISSIONS,
      });
    }

    for (const inv of invites) {
      if (isAdmin && inv.workspaceId === user.uid) continue;
      const meta =
        sharedWorkspaceMeta[inv.workspaceId] ||
        readCachedJson<WorkspaceDoc>(`munjiz_shared_ws_${inv.workspaceId}`);

      list.push({
        workspaceId: inv.workspaceId,
        workspaceName: meta?.name || inv.workspaceName,
        ownerEmail: inv.ownerEmail,
        isOwner: false,
        currency: meta?.currency || inv.workspaceCurrency || 'ج.م',
        logoDataUrl: meta?.logoDataUrl || '',
        role: inv.role || 'custom',
        permissions: inv.permissions,
      });
    }

    return list;
  }, [user, ownWorkspace, profile, invites, sharedWorkspaceMeta]);

  const activeWorkspace = useMemo<ActiveWorkspaceContext | null>(() => {
    if (availableWorkspaces.length === 0) return null;
    const found = availableWorkspaces.find((w) => w.workspaceId === selectedWorkspaceId);
    if (found) return found;
    return availableWorkspaces[0];
  }, [availableWorkspaces, selectedWorkspaceId]);

  useEffect(() => {
    if (!activeWorkspace) return;
    try {
      if (activeWorkspace.logoDataUrl) {
        localStorage.setItem(BRAND_LOGO_CACHE_KEY, activeWorkspace.logoDataUrl);
      } else if (activeWorkspace.isOwner) {
        localStorage.removeItem(BRAND_LOGO_CACHE_KEY);
      }
      if (activeWorkspace.workspaceName) {
        localStorage.setItem(BRAND_NAME_CACHE_KEY, activeWorkspace.workspaceName);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [activeWorkspace]);

  const selectWorkspace = (workspaceId: string) => {
    setSelectedWorkspaceId(workspaceId);
    localStorage.setItem('munjiz_active_workspace', workspaceId);
  };

  const signInWithGoogle = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setAuthError('يتطلب تسجيل الدخول لأول مرة اتصالاً بالإنترنت، وبعدها يعمل التطبيق معك بدون نت.');
      return;
    }
    pendingRejectionErrorRef.current = null;
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تسجيل الدخول';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(
          'حدث خطأ أثناء تسجيل الدخول بحساب Gmail. يرجى التأكد من الاتصال بالإنترنت والمحاولة مجدداً.'
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  const signInWithName = async (rawName: string) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setAuthError('يتطلب تسجيل الدخول لأول مرة اتصالاً بالإنترنت، وبعدها يعمل التطبيق معك بدون نت.');
      return;
    }
    const { cleanName, authEmail, authPassword } = nameToCredentials(rawName);
    if (cleanName.length < 3 || cleanName.length > LIMITS.USERNAME_MAX) {
      setAuthError('يرجى إدخال الاسم المسجل الصحيح (3 أحرف على الأقل).');
      return;
    }

    pendingRejectionErrorRef.current = null;
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, authEmail, authPassword);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        setAuthError(
          `خدمة الدخول بالاسم تحتاج تفعيل Email/Password من Firebase Console في مشروع (${firebaseConfig.projectId}) ← Authentication ← Sign-in method.`
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        void recordUnauthorizedLoginAttempt({
          attemptedIdentity: `الاسم: ${cleanName}`,
          method: 'password',
          reason: 'wrong_credentials',
        });
        setAuthError('هذا الاسم غير مسجل أو غير مصرح له بالدخول. تم تسجيل المحاولة وإبلاغ الإدارة.');
      } else if (code === 'auth/too-many-requests') {
        void recordUnauthorizedLoginAttempt({
          attemptedIdentity: `الاسم: ${cleanName}`,
          method: 'password',
          reason: 'wrong_credentials',
        });
        setAuthError('تم تجاوز عدد المحاولات المسموح به، يرجى الانتظار قليلاً والمحاولة مجدداً.');
      } else {
        setAuthError('تعذر تسجيل الدخول على السحابة الآن، يرجى التحقق من الاتصال والمحاولة مجدداً.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const logout = async () => {
    pendingRejectionErrorRef.current = null;
    await signOut(auth);
  };

  const updateCurrency = async (currency: string) => {
    if (!user || !isSystemAdminUser(user)) return;
    const clean = currency.trim().slice(0, LIMITS.CURRENCY_MAX) || 'ج.م';
    const nextProfile = profile ? { ...profile, currency: clean } : null;
    if (nextProfile) {
      setProfile(nextProfile);
      writeCachedJson(`munjiz_profile_${user.uid}`, nextProfile);
    }
    if (ownWorkspace) {
      const nextWs = { ...ownWorkspace, currency: clean };
      setOwnWorkspace(nextWs);
      writeCachedJson(`munjiz_workspace_${user.uid}`, nextWs);
    }

    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'users', user.uid), {
        currency: clean,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      `users/${user.uid}`
    );

    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', user.uid), {
        currency: clean,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      `workspaces/${user.uid}`
    );
  };

  const updateWorkspaceName = async (name: string) => {
    if (!user || !isSystemAdminUser(user)) return;
    const clean = name.trim().slice(0, LIMITS.DISPLAY_NAME_MAX);
    if (!clean) return;
    if (ownWorkspace) {
      const nextWs = { ...ownWorkspace, name: clean };
      setOwnWorkspace(nextWs);
      writeCachedJson(`munjiz_workspace_${user.uid}`, nextWs);
    }
    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', user.uid), {
        name: clean,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      `workspaces/${user.uid}`
    );
  };

  const updateWorkspaceLogo = async (logoDataUrl: string) => {
    if (!user || !isSystemAdminUser(user)) return;
    if (ownWorkspace) {
      const nextWs = { ...ownWorkspace, logoDataUrl };
      setOwnWorkspace(nextWs);
      writeCachedJson(`munjiz_workspace_${user.uid}`, nextWs);
    }
    try {
      if (logoDataUrl) {
        localStorage.setItem(BRAND_LOGO_CACHE_KEY, logoDataUrl);
      } else {
        localStorage.removeItem(BRAND_LOGO_CACHE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }

    await commitOfflineSafeWrite(
      updateDoc(doc(db, 'workspaces', user.uid), {
        logoDataUrl,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      `workspaces/${user.uid}`
    );
  };

  return (
    <FirebaseContext.Provider
      value={{
        authReady,
        invitesLoaded,
        user,
        profile,
        ownWorkspace,
        invites,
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
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
