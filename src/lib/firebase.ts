import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function canUsePersistentFirestoreCache(): boolean {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return false;
  }
  try {
    const probeKey = '__mido_fs_storage_probe__';
    window.localStorage.setItem(probeKey, '1');
    const stored = window.localStorage.getItem(probeKey);
    window.localStorage.removeItem(probeKey);
    return stored === '1';
  } catch {
    return false;
  }
}

let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(
    app,
    {
      experimentalAutoDetectLongPolling: true,
      localCache: canUsePersistentFirestoreCache()
        ? persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          })
        : memoryLocalCache(),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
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

export async function testConnection(): Promise<ConnectionTestResult> {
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
    if (rawMsg.includes('the client is offline')) {
      console.warn('Firestore connection check: operating in offline mode until backend responds.');
      return {
        status: 'offline',
        checkedAt: Date.now(),
        latencyMs: Math.max(0, Date.now() - startedAt),
        message: 'العميل غير متصل بالخادم (the client is offline).',
      };
    }
    return {
      status: 'error',
      checkedAt: Date.now(),
      latencyMs: Math.max(0, Date.now() - startedAt),
      message: rawMsg,
    };
  }
}

if (typeof navigator === 'undefined' || navigator.onLine !== false) {
  void testConnection();
}

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}
