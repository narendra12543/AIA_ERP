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
  default: "text-[#525252] dark:text-[#B5B5B5] bg-[#F5F5F5] dark:bg-[#181818] border-[#DADADA] dark:border-[#363636]",
  success: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  warning: "text-[#525252] dark:text-[#B5B5B5] bg-[#F5F5F5] dark:bg-[#181818] border-[#DADADA] dark:border-[#363636]",
  danger: "text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20",
  info: "text-[#525252] dark:text-[#B5B5B5] bg-[#F5F5F5] dark:bg-[#181818] border-[#DADADA] dark:border-[#363636]",
};

export function MetricGroup({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        AVEN_SURFACES.card,
        "grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-[#DADADA] dark:divide-[#363636] overflow-hidden",
        className
      )}
    >
      {children}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  helper,
  icon,
  tone = "default",
  grouped = false,
  className,
  onClick,
}: MetricCardProps & { grouped?: boolean }) {
  const Component = onClick ? "button" : "div";
  return (
    <Component
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        grouped
          ? "p-2.5 sm:p-3 md:p-3.5 text-left transition-colors min-w-0 bg-transparent"
          : cn(
              AVEN_SURFACES.card,
              "p-2.5 sm:p-3 md:p-3.5 text-left transition-colors min-w-0",
              onClick ? "hover:border-[#525252] dark:hover:border-[#B5B5B5]" : ""
            ),
        onClick ? "cursor-pointer w-full hover:bg-[#F5F5F5]/80 dark:hover:bg-[#181818]" : "",
        className
      )}
    >
      <div className="flex items-start justify-between gap-1.5 min-w-0">
        <span className={cn(AVEN_TYPOGRAPHY.cardHeading, "text-[#525252] dark:text-[#B5B5B5] leading-[16px] break-words")}>
          {label}
        </span>
        {icon ? (
          <span
            className={cn(
              "hidden sm:inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border",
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
          "mt-1 text-[#080808] dark:text-[#FFFFFF] break-words"
        )}
      >
        {value}
      </div>
      {helper ? (
        <div className={cn(AVEN_TYPOGRAPHY.helper, "mt-0.5 truncate")}>{helper}</div>
      ) : null}
    </Component>
  );
}
