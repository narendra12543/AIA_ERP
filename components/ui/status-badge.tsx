"use client";

import * as React from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { formatStatusLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_VARIANT_MAP: Record<string, BadgeProps["variant"]> = {
  approved: "success",
  paid: "success",
  reimbursed: "success",
  completed: "success",
  active: "success",
  connected: "success",
  accepted: "success",
  verified: "success",
  settled: "success",
  pending: "default",
  pending_approval: "default",
  submitted: "default",
  in_progress: "default",
  processing: "default",
  partial: "default",
  draft: "secondary",
  archived: "secondary",
  closed: "secondary",
  inactive: "secondary",
  issued: "info",
  sent: "info",
  open: "info",
  revised: "info",
  rejected: "destructive",
  cancelled: "destructive",
  failed: "destructive",
  overdue: "destructive",
  expired: "destructive",
  disconnected: "destructive",
};

export interface StatusBadgeProps extends Omit<BadgeProps, "variant"> {
  status: string;
  label?: string;
}

export function StatusBadge({ status, label, className, ...props }: StatusBadgeProps) {
  const key = String(status || "").trim().toLowerCase().replace(/\s+/g, "_");
  const variant = STATUS_VARIANT_MAP[key] ?? "secondary";
  return (
    <Badge variant={variant} className={cn("whitespace-nowrap", className)} {...props}>
      {label ?? formatStatusLabel(status)}
    </Badge>
  );
}
