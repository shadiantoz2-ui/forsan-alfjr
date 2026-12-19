import { getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import firebaseConfig from "../../../firebase-applet-config.json";

const app = getApps().length > 0 ? getApps()[0]! : initializeApp(firebaseConfig);

let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    typeof window !== "undefined"
      ? {
          experimentalAutoDetectLongPolling: true,
          localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
        }
      : {},
    firebaseConfig.firestoreDatabaseId,
  );
} catch {
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = dbInstance;
export const auth = getAuth(app);

async function testConnection() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      try {
        await getDocFromServer(doc(db, "test", "connection"));
      } catch (retryError) {
        if (retryError instanceof Error && retryError.message.includes("the client is offline")) {
          console.error("Please check your Firebase configuration.");
        }
      }
    }
  }
}

if (typeof window !== "undefined" && import.meta.env.MODE !== "test") {
  window.setTimeout(() => {
    const idleWin = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof idleWin.requestIdleCallback === "function") {
      idleWin.requestIdleCallback(() => void testConnection(), { timeout: 2_000 });
    } else {
      void testConnection();
    }
  }, 3_500);
}

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | null;
    email: string | null;
    emailVerified: boolean | null;
    isAnonymous: boolean | null;
    tenantId: string | null;
    providerInfo: {
      providerId: string | null;
      email: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId ?? null,
          email: provider.email ?? null,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (!raw) return fallback;
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
      if (
        typeof parsed.error === "string" &&
        parsed.error.toLowerCase().includes("missing or insufficient permissions")
      ) {
        return "ليست لديك صلاحية لتنفيذ هذه العملية، أو يجب نشر قواعد Firestore المحدثة في المشروع أولاً";
      }
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error;
      }
    } catch {
      /* ignore invalid JSON */
    }
  }
  if (raw.toLowerCase().includes("missing or insufficient permissions")) {
    return "ليست لديك صلاحية لتنفيذ هذه العملية، أو يجب نشر قواعد Firestore المحدثة في المشروع أولاً";
  }
  return raw;
}
