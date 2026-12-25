"use client";

import React, { useState } from "react";
import { Download, FileSpreadsheet, FileText, Printer } from "lucide-react";
import ActionOverflowMenu, { OverflowMenuItem } from "./ActionOverflowMenu";
import { notify } from "../lib/notify";
import type { ReportsHubType } from "../lib/reports-hub";

export interface ContextualReportFilters {
  fy?: string;
  periodPreset?: "full_fy" | "this_month" | "last_month" | "quarter" | "custom" | "all_time";
  month?: string;
  quarter?: string;
  fromDate?: string;
  toDate?: string;
  client?: string;
  supplier?: string;
  employee?: string;
  accountId?: string;
  orderNo?: string;
  department?: string;
  gstType?: string;
  paymentStatus?: string;
  docStatus?: string;
  search?: string;
  selectedIds?: string[];
}

interface ContextualReportMenuProps {
  reportType: ReportsHubType;
  filters?: ContextualReportFilters;
  isDark: boolean;
  canExport?: boolean;
  testId?: string;
  label?: string;
  extraItems?: OverflowMenuItem[];
  onBeforeExport?: () => ContextualReportFilters | void;
}

function getTabHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem("aven_tab_session");
    if (raw) {
      const tok = JSON.parse(raw)?.token;
      if (tok) return { "x-tab-session": tok };
    }
  } catch {}
  return {};
}

export default function ContextualReportMenu({
  reportType,
  filters,
  isDark,
  canExport = true,
  testId = "contextual-report-menu",
  label = "Export & report actions",
  extraItems = [],
  onBeforeExport,
}: ContextualReportMenuProps) {
  const [busyFormat, setBusyFormat] = useState<"pdf" | "xlsx" | "print" | null>(null);

  const buildUrl = (format: "pdf" | "xlsx" | "print") => {
    const merged: ContextualReportFilters = { ...(filters || {}), ...(onBeforeExport?.() || {}) };
    const qs = new URLSearchParams({
      reportType,
      format,
    });
    if (merged.fy) qs.set("fy", merged.fy);
    if (merged.periodPreset) qs.set("periodPreset", merged.periodPreset);
    if (merged.month) qs.set("month", merged.month);
    if (merged.quarter) qs.set("quarter", merged.quarter);
    if (merged.fromDate) qs.set("fromDate", merged.fromDate);
    if (merged.toDate) qs.set("toDate", merged.toDate);
    if (merged.client) qs.set("client", merged.client);
    if (merged.supplier) qs.set("supplier", merged.supplier);
    if (merged.employee) qs.set("employee", merged.employee);
    if (merged.accountId) qs.set("accountId", merged.accountId);
    if (merged.orderNo) qs.set("orderNo", merged.orderNo);
    if (merged.department) qs.set("department", merged.department);
    if (merged.gstType && merged.gstType !== "all") qs.set("gstType", merged.gstType);
    if (merged.paymentStatus && merged.paymentStatus !== "all") qs.set("paymentStatus", merged.paymentStatus);
    if (merged.docStatus && merged.docStatus !== "all") qs.set("docStatus", merged.docStatus);
    if (merged.search) qs.set("search", merged.search);
    if (Array.isArray(merged.selectedIds) && merged.selectedIds.length > 0) {
      qs.set("selectedIds", merged.selectedIds.join(","));
    }
    return `/api/reports/hub/export?${qs.toString()}`;
  };

  const triggerExport = async (format: "pdf" | "xlsx" | "print") => {
    if (!canExport) {
      notify.error("You do not have permission to export this report.");
      return;
    }
    if (busyFormat) return;
    setBusyFormat(format);
    try {
      const url = buildUrl(format);
      const res = await fetch(url, { cache: "no-store", headers: getTabHeaders() });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        notify.error(j.error || `Failed to export ${format.toUpperCase()} report.`);
        return;
      }
      if (format === "print") {
        const html = await res.text();
        const win = window.open("", "_blank", "noopener,noreferrer");
        if (win) {
          win.document.open();
          win.document.write(html);
          win.document.close();
          setTimeout(() => {
            try {
              win.focus();
              win.print();
            } catch {}
          }, 250);
        } else {
          notify.warning("Allow popups to open the print preview window.");
        }
        return;
      }

      const blob = await res.blob();
      const cd = res.headers.get("content-disposition") || "";
      const nameMatch = cd.match(/filename="([^"]+)"/i);
      const fallbackName = `aven360_${reportType}_${new Date().toISOString().slice(0, 10)}.${format}`;
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = nameMatch?.[1] || fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      notify.success(format === "pdf" ? "PDF report downloaded." : "Excel report downloaded.");
    } catch {
      notify.error("Network error while exporting report.");
    } finally {
      setBusyFormat(null);
    }
  };

  const reportItems: OverflowMenuItem[] = [
    ...extraItems,
    {
      id: "ctx_pdf",
      label: busyFormat === "pdf" ? "Generating PDF..." : "PDF Report",
      icon: FileText,
      hidden: !canExport,
      dividerBefore: extraItems.length > 0,
      testId: `${testId}-pdf`,
      onClick: () => void triggerExport("pdf"),
    },
    {
      id: "ctx_xlsx",
      label: busyFormat === "xlsx" ? "Generating Excel..." : "Excel Report",
      icon: FileSpreadsheet,
      hidden: !canExport,
      testId: `${testId}-xlsx`,
      onClick: () => void triggerExport("xlsx"),
    },
    {
      id: "ctx_print",
      label: "Print",
      icon: Printer,
      hidden: !canExport,
      testId: `${testId}-print`,
      onClick: () => void triggerExport("print"),
    },
  ];

  if (reportItems.every((i) => i.hidden)) return null;

  return (
    <ActionOverflowMenu
      testId={testId}
      isDark={isDark}
      label={label}
      items={reportItems}
    />
  );
}
