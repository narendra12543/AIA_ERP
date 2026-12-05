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
        "flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between min-w-0",
        className
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icon ? (
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[#E4E4E7] dark:border-[#303036] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7]">
            {icon}
          </div>
        ) : null}
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className={cn(AVEN_TYPOGRAPHY.pageTitle, "text-[#18181B] dark:text-[#E4E4E7] truncate")}>
              {title}
            </h1>
            {badge}
          </div>
          {description ? (
            <p className={AVEN_TYPOGRAPHY.secondary}>{description}</p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full lg:shrink-0">{actions}</div>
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
