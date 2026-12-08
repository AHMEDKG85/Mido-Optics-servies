import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(
    app,
    {
      experimentalForceLongPolling: true,
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

if (typeof window !== 'undefined') {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    void disableNetwork(firestoreInstance).catch(() => {});
  }
  window.addEventListener('offline', () => {
    void disableNetwork(firestoreInstance).catch(() => {});
  });
  window.addEventListener('online', () => {
    void enableNetwork(firestoreInstance).catch(() => {});
  });
}

export const db = firestoreInstance;
export const auth = getAuth(app);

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

export interface ConnectionTestResult {
  status: 'connected' | 'offline' | 'error';
  checkedAt: number;
  latencyMs: number;
  message: string;
}

export function isFirestoreConnectivityError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('the client is offline') ||
    msg.includes('could not reach cloud firestore backend') ||
    msg.includes('backend didn\'t respond') ||
    msg.includes('network error') ||
    msg.includes('failed to fetch')
  );
}

let inFlightConnectionTest: Promise<ConnectionTestResult> | null = null;

export async function testConnection(): Promise<ConnectionTestResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'offline',
      checkedAt: Date.now(),
      latencyMs: 0,
      message: 'الجهاز غير متصل بالإنترنت حالياً — يعمل التطبيق في الوضع المحلي.',
    };
  }
  if (inFlightConnectionTest) {
    return inFlightConnectionTest;
  }

  inFlightConnectionTest = (async (): Promise<ConnectionTestResult> => {
    const startedAt = Date.now();
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return {
        status: 'connected',
        checkedAt: Date.now(),
        latencyMs: Math.max(0, Date.now() - startedAt),
        message: 'تم الاتصال بخادم Cloud Firestore بنجاح.',
      };
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : String(error);
      if (isFirestoreConnectivityError(error)) {
        return {
          status: 'offline',
          checkedAt: Date.now(),
          latencyMs: Math.max(0, Date.now() - startedAt),
          message: 'تعذر الوصول السريع لخادم Firestore — يعمل التطبيق من الذاكرة المحلية وسيعيد المزامنة تلقائياً.',
        };
      }
      return {
        status: 'error',
        checkedAt: Date.now(),
        latencyMs: Math.max(0, Date.now() - startedAt),
        message: rawMsg,
      };
    } finally {
      inFlightConnectionTest = null;
    }
  })();

  return inFlightConnectionTest;
}

void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}
