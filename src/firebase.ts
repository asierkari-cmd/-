import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  initializeFirestore,
  persistentLocalCache,
  persistentSingleTabManager,
  serverTimestamp,
  setDoc,
  waitForPendingWrites,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { LoginAlertReason, MemberAuthType } from './types';

const app = getApps().find((a) => a.name === '[DEFAULT]') || initializeApp(firebaseConfig);

export const db = initializeFirestore(
  app,
  {
    localCache: persistentLocalCache({
      tabManager: persistentSingleTabManager({ forceOwnership: true }),
    }),
  },
  firebaseConfig.firestoreDatabaseId
);

export const auth = getAuth(app);
void setPersistence(auth, browserLocalPersistence).catch(() => {});

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let lastAlertSentAt = 0;

/**
 * Records an unauthorized or failed login attempt in Firestore for Admin alerting.
 * Never records passwords or sensitive secrets.
 */
export async function recordUnauthorizedLoginAttempt(params: {
  attemptedIdentity: string;
  method: MemberAuthType;
  reason: LoginAlertReason;
}): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const now = Date.now();
  if (now - lastAlertSentAt < 2000) return;
  lastAlertSentAt = now;

  const cleanIdentity =
    (params.attemptedIdentity || 'غير معروف').trim().slice(0, 160) || 'غير معروف';
  const cleanAgent = (typeof navigator !== 'undefined' ? navigator.userAgent : '')
    .trim()
    .slice(0, 200);
  const rand = Math.random().toString(36).slice(2, 8);
  const alertId = `alert_${now}_${rand}`;

  try {
    await setDoc(doc(db, 'loginAlerts', alertId), {
      attemptedIdentity: cleanIdentity,
      method: params.method,
      reason: params.reason,
      userAgent: cleanAgent,
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Ignore logging errors so authentication flow never breaks
  }
}

/**
 * Provisions or re-activates a Name-only Firebase Auth account using an isolated
 * secondary app instance with in-memory persistence so the Admin's session
 * is never interrupted or replaced.
 */
export async function provisionPasswordUserAccount(
  authEmail: string,
  password: string,
  displayName: string
): Promise<string> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('إنشاء حساب دخول جديد بالاسم يتطلب اتصالاً بالإنترنت.');
  }

  const secondaryApp =
    getApps().find((a) => a.name === 'munjiz-user-provisioner') ||
    initializeApp(firebaseConfig, 'munjiz-user-provisioner');
  const secondaryAuth = getAuth(secondaryApp);
  await setPersistence(secondaryAuth, inMemoryPersistence);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, password);
    if (displayName.trim()) {
      await updateProfile(cred.user, { displayName: displayName.trim() }).catch(() => {});
    }
    const uid = cred.user.uid;
    await signOut(secondaryAuth).catch(() => {});
    return uid;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/email-already-in-use') {
      try {
        const existingCred = await signInWithEmailAndPassword(secondaryAuth, authEmail, password);
        if (displayName.trim() && existingCred.user.displayName !== displayName.trim()) {
          await updateProfile(existingCred.user, { displayName: displayName.trim() }).catch(() => {});
        }
        const uid = existingCred.user.uid;
        await signOut(secondaryAuth).catch(() => {});
        return uid;
      } catch {
        await signOut(secondaryAuth).catch(() => {});
        throw new Error('هذا الاسم مسجل بالفعل، يرجى اختيار اسم مختلف أو إضافة لقب.');
      }
    }

    await signOut(secondaryAuth).catch(() => {});
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        `خدمة الدخول بالاسم تحتاج تفعيل Email/Password من Firebase Console في مشروع (${firebaseConfig.projectId}) ← Authentication ← Sign-in method.`
      );
    }
    if (code === 'auth/admin-restricted-operation') {
      throw new Error(
        `تسجيل الحسابات الجديدة مقيّد في مشروع (${firebaseConfig.projectId}). تأكد من تفعيل "Enable create (sign-up)" في Authentication ← Settings ← User actions.`
      );
    }
    if (code === 'auth/weak-password' || code === 'auth/invalid-email') {
      throw new Error('الاسم المدخل غير صالح؛ يرجى كتابة 3 أحرف على الأقل.');
    }
    throw new Error('تعذر إنشاء حساب المستخدم على السحابة الآن، يرجى التحقق من الإنترنت والمحاولة مجدداً.');
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function emitQuickSavedToast(message = 'تم الحفظ السريع ومزامنة التغيير'): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('munjiz:quick-saved', { detail: { message } }));
  }
}

/**
 * Executes an instant local-first Firestore write (persisted immediately to
 * IndexedDB in <10ms for blazing-fast saves and automatic cloud sync).
 */
export async function commitOfflineSafeWrite(
  writePromise: Promise<unknown>,
  operationType: OperationType,
  path: string
): Promise<void> {
  const guarded = writePromise.catch((err) => {
    handleFirestoreError(err, operationType, path);
  });

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    emitQuickSavedToast('تم الحفظ السريع محلياً (سيتم الرفع عند توفر النت)');
    return;
  }

  await Promise.race([
    guarded,
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, 40);
    }),
  ]);
  emitQuickSavedToast('تم الحفظ السريع ✓');
}

/**
 * Flushes any queued local offline mutations to Cloud Firestore once connectivity returns.
 */
export async function flushOfflineCloudSync(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    await waitForPendingWrites(db);
  } catch {
    // Firestore SDK continues automatic background retry
  }
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.info('Running in offline cache mode until connection returns.');
    }
  }
}

void testConnection();
