"use client";

import React, { createContext, useContext, useState, useMemo, useCallback, useEffect, useRef } from "react";
import { getCurrentFY, normalizeFYCode } from "../lib/financial-year";

interface FinancialYearContextValue {
  selectedFY: string;
  currentFY: string;
  setSelectedFY: (fy: string) => void;
  resetToCurrentFY: () => void;
  refreshCurrentFY: () => void;
}

const FinancialYearContext = createContext<FinancialYearContextValue | undefined>(undefined);

export function FinancialYearProvider({ children }: { children: React.ReactNode }) {
  const [currentFY, setCurrentFY] = useState<string>(() => getCurrentFY());
  const [selectedFY, setSelectedFYState] = useState<string>(() => getCurrentFY());
  const currentFYRef = useRef(currentFY);
  currentFYRef.current = currentFY;

  const refreshCurrentFY = useCallback(() => {
    const nextFY = getCurrentFY();
    if (nextFY !== currentFYRef.current) {
      const prevCurrent = currentFYRef.current;
      setCurrentFY(nextFY);
      // Roll over selectedFY automatically if user was viewing the previous current FY
      setSelectedFYState((prevSel) => (prevSel === prevCurrent ? nextFY : prevSel));
    }
  }, []);

  useEffect(() => {
    const interval = setInterval(refreshCurrentFY, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshCurrentFY();
    };
    window.addEventListener("focus", refreshCurrentFY);
    window.addEventListener("aven:fy-check", refreshCurrentFY);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", refreshCurrentFY);
      window.removeEventListener("aven:fy-check", refreshCurrentFY);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshCurrentFY]);

  const setSelectedFY = useCallback((fy: string) => {
    setSelectedFYState(normalizeFYCode(fy));
  }, []);

  const resetToCurrentFY = useCallback(() => {
    const latest = getCurrentFY();
    setCurrentFY(latest);
    setSelectedFYState(latest);
  }, []);

  const value = useMemo(
    () => ({
      selectedFY,
      currentFY,
      setSelectedFY,
      resetToCurrentFY,
      refreshCurrentFY,
    }),
    [selectedFY, currentFY, setSelectedFY, resetToCurrentFY, refreshCurrentFY]
  );

  return <FinancialYearContext.Provider value={value}>{children}</FinancialYearContext.Provider>;
}

export function useFinancialYear(): FinancialYearContextValue {
  const ctx = useContext(FinancialYearContext);
  if (!ctx) {
    const fallbackFY = getCurrentFY();
    return {
      selectedFY: fallbackFY,
      currentFY: fallbackFY,
      setSelectedFY: () => {},
      resetToCurrentFY: () => {},
      refreshCurrentFY: () => {},
    };
  }
  return ctx;
}
