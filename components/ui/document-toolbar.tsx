"use client";

import * as React from "react";
import { Mail, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { AVEN_SURFACES } from "@/lib/design-system";

export interface DocumentToolbarProps {
  title: string;
  documentNo?: string;
  badge?: React.ReactNode;
  onEmail?: () => void;
  onSavePdf?: () => void;
  emailDisabled?: boolean;
  pdfDisabled?: boolean;
  pdfBusy?: boolean;
  extraActions?: React.ReactNode;
  className?: string;
}

/**
 * Universal Monochrome Document Toolbar for Quotation, Proforma Invoice,
 * Tax Invoice, and Purchase Order external action bars.
 */
export function DocumentToolbar({
  title,
  documentNo,
  badge,
  onEmail,
  onSavePdf,
  emailDisabled,
  pdfDisabled,
  pdfBusy,
  extraActions,
  className,
}: DocumentToolbarProps) {
  return (
    <div
      className={cn(
        AVEN_SURFACES.card,
        "px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 no-print",
        className
      )}
    >
      <div className="flex items-center gap-2 min-w-0 flex-wrap">
        <span className="text-[13px] md:text-[14px] leading-[20px] font-semibold text-[#18181B] dark:text-[#E4E4E7] truncate">
          {title}
        </span>
        {documentNo ? (
          <span className="text-[12px] leading-[16px] font-medium tabular-nums px-2 py-0.5 rounded-[5px] border border-[#E4E4E7] dark:border-[#303036] bg-[#F4F4F5] dark:bg-[#202023] text-[#52525B] dark:text-[#A1A1AA] truncate">
            {documentNo}
          </span>
        ) : null}
        {badge}
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {extraActions}
        {onEmail ? (
          <button
            type="button"
            onClick={onEmail}
            disabled={emailDisabled}
            className={AVEN_SURFACES.neutralBtn}
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>Email</span>
          </button>
        ) : null}
        {onSavePdf ? (
          <button
            type="button"
            onClick={onSavePdf}
            disabled={pdfDisabled || pdfBusy}
            className={AVEN_SURFACES.neutralBtn}
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>{pdfBusy ? "Exporting..." : "Save PDF"}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
