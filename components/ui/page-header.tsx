"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { AVEN_TYPOGRAPHY } from "@/lib/design-system";

export interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  icon,
  actions,
  badge,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between min-w-0",
        className
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        {icon ? (
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#FFFFFF] dark:bg-[#1B2026] text-[#17191C] dark:text-[#F1F3F5]">
            {icon}
          </div>
        ) : null}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h1 className={cn(AVEN_TYPOGRAPHY.pageTitle, "text-[#17191C] dark:text-[#F1F3F5] truncate")}>
              {title}
            </h1>
            {badge}
          </div>
          {description ? (
            <p className={cn(AVEN_TYPOGRAPHY.secondary, "hidden sm:block truncate")}>{description}</p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full sm:shrink-0">{actions}</div>
      ) : null}
    </div>
  );
}

export interface SectionHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function SectionHeader({
  title,
  description,
  actions,
  className,
}: SectionHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between",
        className
      )}
    >
      <div className="min-w-0">
        <h2 className={cn(AVEN_TYPOGRAPHY.sectionHeading, "text-zinc-900 dark:text-zinc-100")}>
          {title}
        </h2>
        {description ? (
          <p className={AVEN_TYPOGRAPHY.secondary}>{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}
