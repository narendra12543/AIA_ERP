"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { AVEN_SURFACES, AVEN_TYPOGRAPHY } from "@/lib/design-system";

export interface MetricCardProps {
  label: React.ReactNode;
  value: React.ReactNode;
  helper?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: "default" | "success" | "warning" | "danger" | "info";
  className?: string;
  onClick?: () => void;
}

const TONE_ICON_STYLE: Record<NonNullable<MetricCardProps["tone"]>, string> = {
  default: "text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800",
  success: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  warning: "text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20",
  danger: "text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20",
  info: "text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/20",
};

export function MetricCard({
  label,
  value,
  helper,
  icon,
  tone = "default",
  className,
  onClick,
}: MetricCardProps) {
  const Component = onClick ? "button" : "div";
  return (
    <Component
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        AVEN_SURFACES.card,
        "p-3 sm:p-4 text-left transition-colors",
        onClick ? "hover:border-amber-500/50 cursor-pointer w-full" : "",
        className
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={cn(AVEN_TYPOGRAPHY.cardHeading, "text-zinc-600 dark:text-zinc-400 truncate")}>
          {label}
        </span>
        {icon ? (
          <span
            className={cn(
              "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border",
              TONE_ICON_STYLE[tone]
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <div
        className={cn(
          AVEN_TYPOGRAPHY.kpiAmount,
          "mt-2 text-zinc-950 dark:text-zinc-50 break-words"
        )}
      >
        {value}
      </div>
      {helper ? (
        <div className={cn(AVEN_TYPOGRAPHY.helper, "mt-1 truncate")}>{helper}</div>
      ) : null}
    </Component>
  );
}
