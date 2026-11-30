"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

export type ModuleRefreshHandler = (ctx: { signal: AbortSignal }) => Promise<void>;
export type CacheInvalidator = () => void;

export interface CoreRefreshResult {
  sessionValid: boolean;
  failed: string[];
}

interface SystemRefreshContextValue {
  isRefreshing: boolean;
  lastRefreshedAt: number | null;
  refreshVersion: number;
  triggerSystemRefresh: () => Promise<void>;
  registerRefreshHandler: (id: string, handler: ModuleRefreshHandler) => () => void;
  registerCacheInvalidator: (id: string, invalidator: CacheInvalidator) => () => void;
}

const SystemRefreshContext = createContext<SystemRefreshContextValue | null>(null);

interface SystemRefreshProviderProps {
  children: React.ReactNode;
  onRefreshCore: (signal: AbortSignal) => Promise<CoreRefreshResult>;
}

export function SystemRefreshProvider({
  children,
  onRefreshCore,
}: SystemRefreshProviderProps) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const handlersRef = useRef<Map<string, ModuleRefreshHandler>>(new Map());
  const invalidatorsRef = useRef<Map<string, CacheInvalidator>>(new Map());
  const inFlightRef = useRef<Promise<void> | null>(null);
  const onRefreshCoreRef = useRef(onRefreshCore);
  onRefreshCoreRef.current = onRefreshCore;

  const registerRefreshHandler = useCallback(
    (id: string, handler: ModuleRefreshHandler) => {
      handlersRef.current.set(id, handler);
      return () => {
        if (handlersRef.current.get(id) === handler) {
          handlersRef.current.delete(id);
        }
      };
    },
    []
  );

  const registerCacheInvalidator = useCallback(
    (id: string, invalidator: CacheInvalidator) => {
      invalidatorsRef.current.set(id, invalidator);
      return () => {
        if (invalidatorsRef.current.get(id) === invalidator) {
          invalidatorsRef.current.delete(id);
        }
      };
    },
    []
  );

  const triggerSystemRefresh = useCallback(async () => {
    // Single-flight deduplication: return existing in-flight refresh promise
    if (inFlightRef.current) {
      return inFlightRef.current;
    }

    const run = async () => {
      setIsRefreshing(true);
      const ctrl = new AbortController();
      const timeoutId = setTimeout(() => ctrl.abort(), 20000);

      try {
        // 1. Revalidate authentication session, permissions & shared core ERP datasets
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("aven:fy-check"));
        }
        const coreResult = await onRefreshCoreRef.current(ctrl.signal);
        if (!coreResult.sessionValid) {
          return;
        }

        // 2. Invalidate stale module-level caches before active revalidation
        for (const inv of Array.from(invalidatorsRef.current.values())) {
          try {
            inv();
          } catch {
            // non-fatal
          }
        }
        setRefreshVersion((v) => v + 1);

        // 3. Refresh all mounted active modules in controlled parallel execution
        const entries = Array.from(handlersRef.current.entries());
        const results = await Promise.allSettled(
          entries.map(async ([id, fn]) => {
            await fn({ signal: ctrl.signal });
            return id;
          })
        );

        const failedModules: string[] = [...coreResult.failed];
        results.forEach((res, idx) => {
          if (res.status === "rejected") {
            failedModules.push(entries[idx][0]);
          }
        });

        setLastRefreshedAt(Date.now());

        const anyModuleSucceeded = results.some((r) => r.status === "fulfilled");
        if (failedModules.length === 0) {
          toast.success("System refreshed successfully");
        } else if (anyModuleSucceeded || failedModules.length < 4) {
          toast.warning(
            `Partial refresh: ${failedModules.join(", ")} could not update. Existing data preserved.`
          );
        } else {
          toast.error("System refresh failed. Existing data preserved — please retry.");
        }
      } catch (err: any) {
        if (err?.name === "AbortError") {
          toast.error("Refresh timed out. Existing data preserved — please retry.");
        } else {
          toast.error("Refresh failed. Please check your network connection and retry.");
        }
      } finally {
        clearTimeout(timeoutId);
        setIsRefreshing(false);
        inFlightRef.current = null;
      }
    };

    const p = run();
    inFlightRef.current = p;
    return p;
  }, []);

  return (
    <SystemRefreshContext.Provider
      value={{
        isRefreshing,
        lastRefreshedAt,
        refreshVersion,
        triggerSystemRefresh,
        registerRefreshHandler,
        registerCacheInvalidator,
      }}
    >
      {children}
    </SystemRefreshContext.Provider>
  );
}

export function useSystemRefresh(): SystemRefreshContextValue | null {
  return useContext(SystemRefreshContext);
}

/**
 * Convenience hook for mounted ERP modules to register their refresh handler
 * with the centralized Global Refresh Coordinator.
 */
export function useRegisterModuleRefresh(
  moduleId: string,
  handler: ModuleRefreshHandler
) {
  const ctx = useSystemRefresh();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!ctx) return;
    return ctx.registerRefreshHandler(moduleId, (opts) => handlerRef.current(opts));
  }, [ctx, moduleId]);
}
