"use client";

import * as React from "react";
import { AlertCircle, Inbox, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { AVEN_SURFACES, AVEN_TYPOGRAPHY } from "@/lib/design-system";
import { Button } from "@/components/ui/button";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        AVEN_SURFACES.cardMuted,
        "flex flex-col items-center justify-center text-center px-4 py-10",
        className
      )}
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-400">
        {icon ?? <Inbox className="h-5 w-5" />}
      </div>
      <div className={cn(AVEN_TYPOGRAPHY.subsectionHeading, "mt-3 text-zinc-900 dark:text-zinc-100")}>
        {title}
      </div>
      {description ? (
        <p className={cn(AVEN_TYPOGRAPHY.secondary, "mt-1 max-w-md")}>{description}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function LoadingState({
  label = "Loading data...",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-2.5 py-10 text-zinc-500 dark:text-zinc-400",
        AVEN_TYPOGRAPHY.body,
        className
      )}
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-4 w-4 animate-spin text-[#080808] dark:text-[#FFFFFF]" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({
  title = "Unable to load data",
  description,
  onRetry,
  className,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-[8px] border border-rose-500/30 bg-rose-500/5 px-4 py-6 text-center",
        className
      )}
      role="alert"
    >
      <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-[8px] bg-rose-500/10 text-rose-500">
        <AlertCircle className="h-4 w-4" />
      </div>
      <div className={cn(AVEN_TYPOGRAPHY.subsectionHeading, "mt-2.5 text-zinc-900 dark:text-zinc-100")}>
        {title}
      </div>
      {description ? (
        <p className={cn(AVEN_TYPOGRAPHY.secondary, "mt-1")}>{description}</p>
      ) : null}
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-3">
          Retry
        </Button>
      ) : null}
    </div>
  );
}
