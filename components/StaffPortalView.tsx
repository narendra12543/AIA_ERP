"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import { hasPermission } from "../lib/permissions";
import {
  Plus,
  Receipt,
  CheckCircle2,
  Clock,
  XCircle,
  Wallet,
  Bell,
  User as UserIcon,
  Upload,
  ChevronDown,
  ChevronUp,
  Send,
  Save,
  Trash2,
  RefreshCw,
  FileText,
  BadgeIndianRupee,
  Calendar,
  Download,
  Share2,
} from "lucide-react";
import { User } from "../lib/types";
import { captureOrPickNativeMedia, isCapacitorNative } from "../lib/native-bridge";
import { useRegisterModuleRefresh } from "../contexts/SystemRefreshContext";
import { inr } from "../lib/vba-engine";
import { useFinancialYear } from "../contexts/FinancialYearContext";
import {
  formatFYLabel,
  formatIndianDate,
  getCurrentBusinessDate,
  getFYMonths,
  listAvailableFYs,
} from "../lib/financial-year";
import { PageHeader, SectionHeader } from "./ui/page-header";
import { MetricCard, MetricGroup } from "./ui/metric-card";
import { StatusBadge } from "./ui/status-badge";
import { formatDisplayDate, formatDisplayTimestamp, formatINR } from "../lib/format";
import { AVEN_SURFACES, AVEN_TYPOGRAPHY } from "../lib/design-system";
import PasskeyManagementCard from "./PasskeyManagementCard";

const ReportExportShareDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });

export type StaffPortalTab =
  | "dashboard"
  | "add_expense"
  | "my_expenses"
  | "reimbursements"
  | "notifications"
  | "profile";

interface StaffPortalViewProps {
  currentUser: User | null;
  theme?: "dark" | "light";
  activeTab: StaffPortalTab;
  onTabChange: (tab: StaffPortalTab) => void;
  enableReporting?: boolean;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string }) => void;
  recoveredExpensePayload?: any;
  onExpenseRecoveryChange?: (payload: any | null) => void;
  onClearRecoveredExpense?: () => void;
}

interface ExpenseCategory {
  id: number;
  name: string;
  code: string;
}

interface ExpenseClaim {
  id: number;
  claim_no: string;
  expense_date: string;
  financial_year: string;
  category_id: number | null;
  category_name: string;
  title: string;
  description?: string;
  vendor_or_payee?: string;
  bill_no?: string;
  payment_mode: string;
  amount: number;
  receipt_url?: string;
  status: string;
  reimbursement_status: string;
  rejection_reason?: string;
  reimbursement_ref?: string;
  reimbursed_at?: string;
  created_at: string;
}

interface ReimbursementRow {
  id: number | string;
  voucher_no?: string;
  reimbursement_no?: string;
  claim_id?: number | string;
  expense_claim_id?: number | string;
  claim_no?: string;
  amount: number;
  payment_mode: string;
  reference_no?: string;
  payment_date?: string;
  paid_date?: string;
  reversal_status?: string;
  acknowledged_by_employee?: boolean;
  acknowledged_at?: string;
  notes?: string;
}

interface NotificationRow {
  id: number;
  title: string;
  message: string;
  type: string;
  is_read: boolean;
  created_at: string;
}

interface EmployeeProfile {
  employee_id: string;
  full_name: string;
  email: string;
  role: string;
  designation?: string;
  department?: string;
  phone?: string;
  mobile?: string;
  joining_date?: string;
  status: string;
}

export default function StaffPortalView({
  currentUser,
  theme = "dark",
  activeTab,
  onTabChange,
  enableReporting = true,
  onEmailReport,
  recoveredExpensePayload,
  onExpenseRecoveryChange,
  onClearRecoveredExpense,
}: StaffPortalViewProps) {
  const isDark = theme === "dark";
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const canOpenReports =
    Boolean(enableReporting) &&
    (hasPermission(currentUser, "reports.view") ||
      hasPermission(currentUser, "reports.export") ||
      hasPermission(currentUser, "expenses.export"));
  const { selectedFY, setSelectedFY, currentFY } = useFinancialYear();

  const [claims, setClaims] = useState<ExpenseClaim[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [reimbursements, setReimbursements] = useState<ReimbursementRow[]>([]);
  const [advances, setAdvances] = useState<any[]>([]);
  const [ackingId, setAckingId] = useState<string | number | null>(null);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [profile, setProfile] = useState<EmployeeProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>("ALL");
  const [exportingPdf, setExportingPdf] = useState(false);
  const setStatusMessage = (m: { type: "ok" | "err"; text: string } | null) => {
    if (!m) return;
    if (m.type === "ok") notify.success(m.text);
    else notify.error(m.text);
  };

  // Quick Expense Form State (<60s workflow)
  const [editingClaimId, setEditingClaimId] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [title, setTitle] = useState("");
  const [expenseDate, setExpenseDate] = useState(getCurrentBusinessDate());
  const [paymentMode, setPaymentMode] = useState("Personal UPI");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [showOptional, setShowOptional] = useState(false);
  const [vendorOrPayee, setVendorOrPayee] = useState("");
  const [billNo, setBillNo] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const hadDirtyExpenseRef = React.useRef(false);

  React.useEffect(() => {
    if (!onExpenseRecoveryChange) return;
    const isDirty = Boolean(
      amount.trim() || title.trim() || vendorOrPayee.trim() || billNo.trim() || description.trim() || receiptUrl
    );
    if (!isDirty) {
      if (hadDirtyExpenseRef.current) {
        hadDirtyExpenseRef.current = false;
        onExpenseRecoveryChange(null);
      }
      return;
    }
    hadDirtyExpenseRef.current = true;
    onExpenseRecoveryChange({
      editingClaimId,
      amount,
      categoryId,
      title,
      expenseDate,
      paymentMode,
      receiptUrl,
      vendorOrPayee,
      billNo,
      description,
    });
  }, [
    editingClaimId,
    amount,
    categoryId,
    title,
    expenseDate,
    paymentMode,
    receiptUrl,
    vendorOrPayee,
    billNo,
    description,
    onExpenseRecoveryChange,
  ]);

  React.useEffect(() => {
    if (!recoveredExpensePayload || typeof recoveredExpensePayload !== "object") return;
    setEditingClaimId(recoveredExpensePayload.editingClaimId ?? null);
    if (recoveredExpensePayload.amount !== undefined) setAmount(String(recoveredExpensePayload.amount || ""));
    if (recoveredExpensePayload.categoryId !== undefined) setCategoryId(String(recoveredExpensePayload.categoryId || ""));
    if (recoveredExpensePayload.title !== undefined) setTitle(String(recoveredExpensePayload.title || ""));
    if (recoveredExpensePayload.expenseDate) setExpenseDate(String(recoveredExpensePayload.expenseDate));
    if (recoveredExpensePayload.paymentMode) setPaymentMode(String(recoveredExpensePayload.paymentMode));
    if (recoveredExpensePayload.receiptUrl !== undefined) setReceiptUrl(String(recoveredExpensePayload.receiptUrl || ""));
    if (recoveredExpensePayload.vendorOrPayee !== undefined) setVendorOrPayee(String(recoveredExpensePayload.vendorOrPayee || ""));
    if (recoveredExpensePayload.billNo !== undefined) setBillNo(String(recoveredExpensePayload.billNo || ""));
    if (recoveredExpensePayload.description !== undefined) setDescription(String(recoveredExpensePayload.description || ""));
    onTabChange("add_expense");
    onClearRecoveredExpense?.();
  }, [recoveredExpensePayload, onClearRecoveredExpense, onTabChange]);

  // Filters
  const [claimStatusFilter, setClaimStatusFilter] = useState("ALL");
  const [claimSearch, setClaimSearch] = useState("");
  const [previewReceipt, setPreviewReceipt] = useState<string | null>(null);

  const cardBg = isDark
    ? "bg-[rgba(18,18,22,0.78)] backdrop-blur-xl border-[#2C2C32] text-[#FFFFFF] shadow-[0_8px_24px_rgba(0,0,0,0.34)]"
    : "bg-[rgba(255,255,255,0.82)] backdrop-blur-xl border-white/85 text-[#080808] shadow-[0_8px_24px_rgba(15,23,42,0.05)]";
  const subCardBg = isDark
    ? "bg-[rgba(28,28,34,0.82)] border-[#34343C]"
    : "bg-[rgba(244,245,248,0.88)] border-[#E2E4EA]";
  const inputCls = isDark
    ? "bg-[rgba(12,12,16,0.86)] border-[#34343C] text-[#FFFFFF] placeholder-[#8E8E98] focus:border-[#B5B5B5]"
    : "bg-[rgba(255,255,255,0.92)] border-[#DCDFE6] text-[#080808] placeholder-[#6B7280] focus:border-[#525252]";
  const textMuted = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const textHeader = isDark ? "text-[#FFFFFF]" : "text-[#080808]";

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const monthParam = selectedFY !== "ALL" && selectedMonth !== "ALL" ? `&month=${encodeURIComponent(selectedMonth)}` : "";
      const [expRes, catRes, reimbRes, advRes, notifRes, empRes] = await Promise.all([
        fetch(`/api/expenses?fy=${encodeURIComponent(selectedFY)}${monthParam}&scope=mine`, { cache: "no-store" }),
        fetch(`/api/expenses/categories`, { cache: "no-store" }),
        fetch(`/api/expenses/reimbursements?fy=${encodeURIComponent(selectedFY)}`, { cache: "no-store" }),
        fetch(`/api/expenses/advances?fy=${encodeURIComponent(selectedFY)}`, { cache: "no-store" }),
        fetch(`/api/notifications`, { cache: "no-store" }),
        fetch(`/api/employees`, { cache: "no-store" }),
      ]);

      if (expRes.ok) {
        const d = await expRes.json();
        setClaims(d.items || d.claims || []);
        setHasLoadedOnce(true);
      } else {
        setLoadError("Could not load expense records. Please retry.");
      }
      if (catRes.ok) {
        const d = await catRes.json();
        const cats = d.items || d.categories || [];
        setCategories(cats);
        if (!categoryId && cats.length > 0) {
          setCategoryId(String(cats[0].id));
        }
      }
      if (reimbRes.ok) {
        const d = await reimbRes.json();
        setReimbursements(d.items || d.reimbursements || []);
      }
      if (advRes.ok) {
        const d = await advRes.json();
        setAdvances(d.items || []);
      }
      if (notifRes.ok) {
        const d = await notifRes.json();
        setNotifications(d.items || d.notifications || []);
      }
      if (empRes.ok) {
        const d = await empRes.json();
        const mine = (d.items || d.employees || []).find(
          (e: EmployeeProfile & { user_id?: string | number }) =>
            String(e.user_id) === String(currentUser?.id) || e.email === currentUser?.email
        );
        if (mine) setProfile(mine);
      }
    } catch {
      setLoadError("Network error loading expenses. Please retry.");
    } finally {
      setLoading(false);
    }
  }, [selectedFY, selectedMonth, currentUser?.id, currentUser?.email, categoryId]);

  const availableFYs = useMemo(() => listAvailableFYs([], currentFY), [currentFY]);
  const fyMonths = useMemo(() => getFYMonths(selectedFY === "ALL" ? currentFY : selectedFY), [selectedFY, currentFY]);

  useEffect(() => {
    setSelectedMonth("ALL");
  }, [selectedFY]);

  async function handleExportExpensePdf() {
    if (exportingPdf) return;
    setExportingPdf(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/expenses/export-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fy: selectedFY,
          month: selectedFY === "ALL" ? "ALL" : selectedMonth,
          status: claimStatusFilter,
          scope: "own",
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setStatusMessage({ type: "err", text: err?.error || "Failed to export expense report PDF." });
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get("Content-Disposition") || "";
      const match = disp.match(/filename="([^"]+)"/i);
      const filename = match?.[1] || `AVEN_Expense_Report_FY_${selectedFY}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setStatusMessage({ type: "ok", text: `Exported ${filename}` });
    } catch {
      setStatusMessage({ type: "err", text: "Network error exporting expense PDF." });
    } finally {
      setExportingPdf(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useRegisterModuleRefresh("staff_portal", async () => {
    await loadAll();
  });

  const kpis = useMemo(() => {
    let total = 0;
    let approved = 0;
    let pending = 0;
    let reimbursed = 0;
    let pendingReimburse = 0;
    claims.forEach((c) => {
      const amt = Number(c.amount || 0);
      total += amt;
      if (c.status === "Submitted") pending += amt;
      if (c.status === "Approved" || c.status === "Partially Approved" || c.status === "Reimbursed") approved += amt;
      if (c.status === "Reimbursed" || c.reimbursement_status === "Paid" || c.reimbursement_status === "Reimbursed") {
        reimbursed += amt;
      } else if (c.status === "Approved" || c.status === "Partially Approved") {
        pendingReimburse += amt;
      }
    });
    return { total, approved, pending, reimbursed, pendingReimburse };
  }, [claims]);

  const resetForm = () => {
    setEditingClaimId(null);
    setAmount("");
    setTitle("");
    setExpenseDate(getCurrentBusinessDate());
    setPaymentMode("Personal UPI");
    setReceiptUrl("");
    setVendorOrPayee("");
    setBillNo("");
    setDescription("");
    setShowOptional(false);
  };

  const handleReceiptUpload = async (file: File) => {
    if (!file) return;
    setUploadingReceipt(true);
    setStatusMessage(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      if (res.ok) {
        const d = await res.json();
        if (d.url) {
          setReceiptUrl(d.url);
          setStatusMessage({ type: "ok", text: "Receipt uploaded successfully." });
          return;
        }
      }
      // Fallback: compact data URL for images under 1.5 MB
      if (file.size <= 1_500_000) {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            setReceiptUrl(reader.result);
            setStatusMessage({ type: "ok", text: "Receipt attached locally." });
          }
        };
        reader.readAsDataURL(file);
      } else {
        setStatusMessage({ type: "err", text: "Receipt too large (max 1.5 MB when offline)." });
      }
    } catch {
      setStatusMessage({ type: "err", text: "Failed to upload receipt." });
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSaveClaim = async (submitAction: "draft" | "submit") => {
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      setStatusMessage({ type: "err", text: "Enter a valid expense amount greater than 0." });
      return;
    }
    if (!title.trim()) {
      setStatusMessage({ type: "err", text: "Enter a short title / purpose for this expense." });
      return;
    }

    setSubmitting(true);
    setStatusMessage(null);
    try {
      const catObj = categories.find((c) => String(c.id) === categoryId);
      const payload = {
        id: editingClaimId,
        amount: numAmount,
        categoryId: categoryId ? Number(categoryId) : null,
        categoryName: catObj?.name || "Other",
        title: title.trim(),
        expenseDate,
        paymentMode,
        receiptUrl: receiptUrl || null,
        vendorOrPayee: vendorOrPayee.trim() || null,
        billNo: billNo.trim() || null,
        description: description.trim() || null,
        action: editingClaimId ? (submitAction === "submit" ? "resubmit" : "update") : submitAction,
      };

      const res = await fetch("/api/expenses", {
        method: editingClaimId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMessage({ type: "err", text: json.error || "Could not save expense." });
        return;
      }

      setStatusMessage({
        type: "ok",
        text: submitAction === "submit" ? "Expense submitted for approval!" : "Saved as draft.",
      });
      resetForm();
      await loadAll();
      onTabChange("my_expenses");
    } catch {
      setStatusMessage({ type: "err", text: "Network error while saving expense." });
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaimAction = async (claimId: number, action: "submit" | "cancel") => {
    try {
      const res = await fetch("/api/expenses", {
        method: action === "cancel" ? "DELETE" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: claimId, action }),
      });
      if (res.ok) {
        setStatusMessage({
          type: "ok",
          text: action === "cancel" ? "Draft deleted." : "Expense submitted for approval.",
        });
        await loadAll();
      } else {
        const err = await res.json().catch(() => ({}));
        setStatusMessage({ type: "err", text: err?.error || "Action failed." });
      }
    } catch {
      setStatusMessage({ type: "err", text: "Network error updating claim." });
    }
  };

  const handleAcknowledgeReimbursement = async (reimbId: number | string) => {
    setAckingId(reimbId);
    try {
      const res = await fetch("/api/expenses/reimbursements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: reimbId, action: "acknowledge" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMessage({ type: "err", text: json?.error || "Failed to acknowledge reimbursement." });
        return;
      }
      setStatusMessage({ type: "ok", text: "Reimbursement receipt acknowledged." });
      await loadAll();
    } catch {
      setStatusMessage({ type: "err", text: "Network error acknowledging receipt." });
    } finally {
      setAckingId(null);
    }
  };

  const handleMarkNotifRead = async (id?: number) => {
    try {
      await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id ? { id } : { markAllRead: true }),
      });
      await loadAll();
    } catch {
      // ignore
    }
  };

  const filteredClaims = useMemo(() => {
    const q = claimSearch.trim().toLowerCase();
    return claims.filter((c) => {
      if (claimStatusFilter !== "ALL" && c.status !== claimStatusFilter) return false;
      if (q) {
        const hay = `${c.claim_no} ${c.title} ${c.category_name} ${c.vendor_or_payee || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [claims, claimStatusFilter, claimSearch]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const tabs: Array<{ id: StaffPortalTab; label: string; badge?: number }> = [
    { id: "dashboard", label: "Dashboard" },
    { id: "add_expense", label: "Add Expense" },
    { id: "my_expenses", label: "aExpense", badge: claims.length },
    { id: "reimbursements", label: "Reimbursements" },
    { id: "notifications", label: "Notifications", badge: unreadCount },
    { id: "profile", label: "My Profile" },
  ];

  const statusBadge = (status: string) => {
    switch (status) {
      case "Approved":
        return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
      case "Reimbursed":
        return "bg-blue-500/15 text-[#52525B] dark:text-[#A1A1AA] border-blue-500/30";
      case "Rejected":
        return "bg-rose-500/15 text-rose-400 border-rose-500/30";
      case "Submitted":
        return "bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border-[#D4D4D8] dark:border-[#38383D]";
      default:
        return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
    }
  };

  return (
    <div className="w-full min-w-0 max-w-6xl mx-auto px-3 py-3 sm:px-4 sm:py-4 md:px-6 md:py-5 space-y-3 md:space-y-4">
      {/* Standardized Enterprise Page Header */}
      <PageHeader
        title="Staff Expense Portal"
        description={`${currentUser?.name || "Employee"} • ${formatFYLabel(selectedFY)}`}
        badge={
          profile?.employee_id ? (
            <span className="text-[11px] leading-[16px] font-medium tabular-nums px-2 py-0.5 rounded-[5px] bg-[#F5F5F5] dark:bg-[#181818] text-[#525252] dark:text-[#B5B5B5] border border-[#DADADA] dark:border-[#363636]">
              {profile.employee_id}
            </span>
          ) : undefined
        }
        className="border-b pb-3 border-[#DADADA] dark:border-[#363636]"
        actions={
          <>
            <div className={`flex items-center gap-1.5 border rounded-[6px] h-[32px] px-2.5 text-[12px] ${subCardBg}`}>
              <Calendar className="w-3.5 h-3.5 text-[#525252] dark:text-[#B5B5B5] shrink-0" />
              <select
                data-testid="expense-fy-select"
                value={selectedFY}
                onChange={(e) => setSelectedFY(e.target.value)}
                className="bg-transparent text-[12px] font-normal focus:outline-none cursor-pointer"
              >
                {availableFYs.map((fy) => (
                  <option key={fy} value={fy} className="bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF]">
                    {fy === currentFY ? `${formatFYLabel(fy)} (Current)` : formatFYLabel(fy)}
                  </option>
                ))}
                <option value="ALL" className="bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF]">All Financial Years</option>
              </select>
            </div>

            <div className={`flex items-center gap-1.5 border rounded-[6px] h-[32px] px-2.5 text-[12px] ${subCardBg}`}>
              <select
                data-testid="expense-month-select"
                aria-label="Select Expense Month"
                disabled={selectedFY === "ALL"}
                value={selectedFY === "ALL" ? "ALL" : selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent text-[12px] font-normal focus:outline-none cursor-pointer disabled:opacity-50"
              >
                <option value="ALL" className="bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF]">
                  {selectedFY === "ALL" ? "All Months (Select FY)" : "All Months"}
                </option>
                {selectedFY !== "ALL" &&
                  fyMonths.map((m) => (
                    <option
                      key={m.monthKey}
                      value={m.monthKey}
                      disabled={m.disabled}
                      className="bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF] disabled:text-zinc-500"
                    >
                      {m.label}{m.isCurrentMonth ? " (Current)" : ""}
                    </option>
                  ))}
              </select>
            </div>

            <button
              type="button"
              data-testid="export-expense-pdf-btn"
              disabled={exportingPdf}
              onClick={handleExportExpensePdf}
              className={AVEN_SURFACES.neutralBtn}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingPdf ? "Exporting..." : "Export PDF"}</span>
            </button>

            {canOpenReports && (
              <button
                type="button"
                data-testid="expense-report-export-btn"
                onClick={() => setReportDialogOpen(true)}
                className={AVEN_SURFACES.neutralBtn}
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Export &amp; Share</span>
              </button>
            )}

            <button
              onClick={() => {
                resetForm();
                onTabChange("add_expense");
              }}
              className={AVEN_SURFACES.primaryBtn}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Quick Expense</span>
            </button>
          </>
        }
      />

      {/* Standardized Monochrome Sub-Navigation Tabs */}
      <div className="w-full min-w-0 max-w-full flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => onTabChange(t.id)}
            className={`shrink-0 px-2.5 h-[30px] rounded-[6px] text-[12px] leading-[16px] font-medium whitespace-nowrap transition-colors cursor-pointer inline-flex items-center gap-1.5 border ${
              activeTab === t.id
                ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                : `bg-transparent border-[#DADADA] dark:border-[#363636] ${textMuted} hover:bg-[#F5F5F5] dark:hover:bg-[#181818] hover:text-[#080808] dark:hover:text-[#FFFFFF]`
            }`}
          >
            <span>{t.label}</span>
            {typeof t.badge === "number" && t.badge > 0 && (
              <span
                className={`text-[11px] leading-[15px] px-1.5 py-0 rounded-[4px] font-medium tabular-nums border ${
                  activeTab === t.id
                    ? "bg-[#FFFFFF]/15 dark:bg-[#080808]/10 text-[#FFFFFF] dark:text-[#080808] border-white/25 dark:border-black/20"
                    : "bg-[#F5F5F5] dark:bg-[#181818] text-[#525252] dark:text-[#B5B5B5] border-[#DADADA] dark:border-[#363636]"
                }`}
              >
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {loadError && (
        <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs font-medium flex items-center justify-between">
          <span>{loadError}</span>
          <button onClick={loadAll} className="underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* TAB 1: DASHBOARD */}
      {activeTab === "dashboard" && (
        <div className="space-y-3 md:space-y-4">
          <MetricGroup>
            <MetricCard
              grouped
              label="My Total Expenses"
              value={
                !hasLoadedOnce && loading ? (
                  <div data-testid="staff-kpi-skeleton" className="h-6 w-24 rounded bg-zinc-500/20 animate-pulse" />
                ) : (
                  formatINR(kpis.total)
                )
              }
              helper={`${claims.length} claims in ${formatFYLabel(selectedFY)}`}
              icon={<Receipt className="w-3.5 h-3.5" />}
            />

            <MetricCard
              grouped
              label="Pending Approval"
              value={
                !hasLoadedOnce && loading ? (
                  <div className="h-6 w-24 rounded bg-zinc-500/20 animate-pulse" />
                ) : (
                  formatINR(kpis.pending)
                )
              }
              helper="Awaiting review"
              icon={<Clock className="w-3.5 h-3.5" />}
            />

            <MetricCard
              grouped
              label="Approved"
              value={
                !hasLoadedOnce && loading ? (
                  <div className="h-6 w-24 rounded bg-zinc-500/20 animate-pulse" />
                ) : (
                  formatINR(kpis.approved)
                )
              }
              helper={`Pending payout: ${formatINR(kpis.pendingReimburse)}`}
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              tone="success"
            />

            <MetricCard
              grouped
              label="Reimbursed"
              value={formatINR(kpis.reimbursed)}
              helper="Settled to account"
              icon={<Wallet className="w-3.5 h-3.5" />}
            />
          </MetricGroup>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={`${AVEN_SURFACES.card} p-3 sm:p-4 space-y-3`}>
              <SectionHeader
                title="Recent Expense Claims"
                actions={
                  <button
                    onClick={() => onTabChange("my_expenses")}
                    className="text-[12px] leading-[18px] font-medium text-[#52525B] dark:text-[#A1A1AA] dark:text-[#52525B] dark:text-[#A1A1AA] hover:underline cursor-pointer"
                  >
                    View all &rarr;
                  </button>
                }
              />
              {claims.length === 0 ? (
                <p className={AVEN_TYPOGRAPHY.secondary + " py-6 text-center"}>
                  No expenses submitted yet. Tap &ldquo;Quick Expense&rdquo; to submit in under 60 seconds.
                </p>
              ) : (
                <div className="space-y-2">
                  {claims.slice(0, 5).map((c) => (
                    <div
                      key={c.id}
                      className={`p-3 rounded-[6px] border ${subCardBg} flex items-center justify-between gap-3`}
                    >
                      <div className="min-w-0">
                        <p className={`text-[13px] leading-[20px] font-medium truncate ${textHeader}`}>{c.title}</p>
                        <p className={`text-[12px] leading-[18px] truncate ${textMuted}`}>
                          {c.claim_no} &bull; {formatDisplayDate(c.expense_date)} &bull; {c.category_name}
                        </p>
                      </div>
                      <div className="text-right shrink-0 flex flex-col items-end gap-1">
                        <p className={`text-[13px] leading-[20px] font-medium tabular-nums ${textHeader}`}>
                          {formatINR(c.amount)}
                        </p>
                        <StatusBadge status={c.status} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={`${AVEN_SURFACES.card} p-3 sm:p-4 space-y-3`}>
              <SectionHeader
                title={
                  <span className="inline-flex items-center gap-1.5">
                    <Bell className="w-4 h-4 text-[#52525B] dark:text-[#A1A1AA]" />
                    <span>Recent Notifications</span>
                  </span>
                }
                actions={
                  unreadCount > 0 ? (
                    <button
                      onClick={() => handleMarkNotifRead()}
                      className="text-[12px] leading-[18px] font-medium text-[#52525B] dark:text-[#A1A1AA] dark:text-[#52525B] dark:text-[#A1A1AA] hover:underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  ) : undefined
                }
              />
              {notifications.length === 0 ? (
                <p className={AVEN_TYPOGRAPHY.secondary + " py-6 text-center"}>No notifications yet.</p>
              ) : (
                <div className="space-y-2">
                  {notifications.slice(0, 5).map((n) => (
                    <div
                      key={n.id}
                      onClick={() => !n.is_read && handleMarkNotifRead(n.id)}
                      className={`p-3 rounded-[6px] border ${subCardBg} ${
                        !n.is_read ? "border-[#D4D4D8] dark:border-[#38383D]" : ""
                      } cursor-pointer`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className={`text-[13px] leading-[20px] font-medium ${textHeader}`}>{n.title}</p>
                        {!n.is_read && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />}
                      </div>
                      <p className={`text-[12px] leading-[18px] mt-0.5 ${textMuted}`}>{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: QUICK EXPENSE FORM (<60s) */}
      {activeTab === "add_expense" && (
        <div className={`p-5 sm:p-6 rounded-xl border ${cardBg} max-w-2xl mx-auto space-y-4`}>
          <div className="flex items-center justify-between border-b pb-3 border-zinc-800">
            <div>
              <h2 className={`text-base font-semibold ${textHeader}`}>
                {editingClaimId ? "Edit Expense Claim" : "Quick Expense Entry (< 60 Seconds)"}
              </h2>
              <p className={`text-xs ${textMuted}`}>Enter amount, category, purpose, and optional receipt.</p>
            </div>
            {editingClaimId && (
              <button onClick={resetForm} className="text-xs text-[#52525B] dark:text-[#A1A1AA] hover:underline cursor-pointer">
                Cancel Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Amount (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 450"
                className={`w-full px-3 py-2.5 rounded-lg border text-sm font-mono font-medium ${inputCls}`}
              />
            </div>

            <div>
              <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Category *</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className={`w-full px-3 py-2.5 rounded-lg border text-sm ${inputCls}`}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Purpose / Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Site Visit Petrol / Client Lunch / Hardware Material"
              className={`w-full px-3 py-2.5 rounded-lg border text-sm ${inputCls}`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Expense Date *</label>
              <input
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className={`w-full px-3 py-2.5 rounded-lg border text-sm ${inputCls}`}
              />
            </div>

            <div>
              <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Payment Method *</label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className={`w-full px-3 py-2.5 rounded-lg border text-sm ${inputCls}`}
              >
                <option value="Personal UPI">Personal UPI (Reimbursable)</option>
                <option value="Personal Cash">Personal Cash (Reimbursable)</option>
                <option value="Personal Card">Personal Card (Reimbursable)</option>
                <option value="Company Card">Company Card</option>
                <option value="Company Bank">Company Bank</option>
              </select>
            </div>
          </div>

          {/* Receipt Upload */}
          <div>
            <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Receipt / Bill Photo</label>
            <div className="flex items-center gap-3 flex-wrap">
              <label className="flex items-center gap-2 px-3.5 py-2 rounded-lg border border-dashed border-[#D4D4D8] dark:border-[#38383D] bg-amber-500/5 text-[#52525B] dark:text-[#A1A1AA] text-xs font-semibold cursor-pointer hover:bg-[#F4F4F5] dark:bg-[#202023]">
                <Upload className="w-4 h-4" />
                <span>{uploadingReceipt ? "Uploading..." : receiptUrl ? "Replace Receipt" : "Upload / Capture Receipt"}</span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleReceiptUpload(f);
                  }}
                />
              </label>
              {isCapacitorNative() && (
                <>
                  <button
                    type="button"
                    disabled={uploadingReceipt}
                    onClick={() => {
                      void captureOrPickNativeMedia("camera").then((f) => {
                        if (f) handleReceiptUpload(f);
                      });
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D4D4D8] dark:border-[#38383D] text-xs font-medium cursor-pointer"
                  >
                    Camera Capture
                  </button>
                  <button
                    type="button"
                    disabled={uploadingReceipt}
                    onClick={() => {
                      void captureOrPickNativeMedia("photos").then((f) => {
                        if (f) handleReceiptUpload(f);
                      });
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D4D4D8] dark:border-[#38383D] text-xs font-medium cursor-pointer"
                  >
                    Photo Library
                  </button>
                </>
              )}
              {receiptUrl && (
                <button
                  type="button"
                  onClick={() => setPreviewReceipt(receiptUrl)}
                  className="text-xs text-emerald-400 underline cursor-pointer"
                >
                  View Attached Receipt
                </button>
              )}
            </div>
          </div>

          {/* Collapsible Optional Details */}
          <button
            type="button"
            onClick={() => setShowOptional(!showOptional)}
            className={`flex items-center gap-1.5 text-xs font-semibold ${textMuted} hover:text-[#52525B] dark:text-[#A1A1AA] cursor-pointer`}
          >
            {showOptional ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>Optional Details (Vendor, Bill No, Notes)</span>
          </button>

          {showOptional && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Vendor / Payee</label>
                <input
                  type="text"
                  value={vendorOrPayee}
                  onChange={(e) => setVendorOrPayee(e.target.value)}
                  placeholder="e.g. HP Petrol Pump"
                  className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Bill / Invoice No</label>
                <input
                  type="text"
                  value={billNo}
                  onChange={(e) => setBillNo(e.target.value)}
                  placeholder="Optional bill number"
                  className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={`block text-xs font-semibold mb-1 ${textMuted}`}>Notes</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Additional context for Accounts..."
                  className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-zinc-800">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSaveClaim("draft")}
              className={`flex items-center gap-1.5 px-4 py-2.5 rounded-lg border text-xs font-medium cursor-pointer ${subCardBg} ${textHeader}`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Draft</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSaveClaim("submit")}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-xs font-medium cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? "Submitting..." : "Submit for Approval"}</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: MY EXPENSES */}
      {activeTab === "my_expenses" && (
        <div className={`p-5 rounded-xl border ${cardBg} space-y-4`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className={`text-sm font-semibold ${textHeader}`}>My Expense Claims ({filteredClaims.length})</h2>
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="text"
                value={claimSearch}
                onChange={(e) => setClaimSearch(e.target.value)}
                placeholder="Search claims..."
                className={`px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
              />
              <select
                value={claimStatusFilter}
                onChange={(e) => setClaimStatusFilter(e.target.value)}
                className={`px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
              >
                <option value="ALL">All Statuses</option>
                <option value="Draft">Draft</option>
                <option value="Submitted">Submitted</option>
                <option value="Approved">Approved</option>
                <option value="Rejected">Rejected</option>
                <option value="Reimbursed">Reimbursed</option>
              </select>
              <button
                onClick={loadAll}
                className={`p-1.5 rounded-lg border ${subCardBg} cursor-pointer`}
                title="Refresh"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {filteredClaims.length === 0 ? (
            <p className={`text-xs py-8 text-center ${textMuted}`}>No matching expense claims found.</p>
          ) : (
            <div className="space-y-2.5">
              {filteredClaims.map((c) => (
                <div key={c.id} className={`p-3.5 rounded-xl border ${subCardBg} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-mono font-medium text-[#52525B] dark:text-[#A1A1AA]">{c.claim_no}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border ${statusBadge(c.status)}`}>
                        {c.status}
                      </span>
                      <span className={`text-[11px] ${textMuted}`}>{formatIndianDate(c.expense_date)}</span>
                    </div>
                    <p className={`text-sm font-medium ${textHeader}`}>{c.title}</p>
                    <p className={`text-xs ${textMuted}`}>
                      {c.category_name} &bull; {c.payment_mode}
                      {c.vendor_or_payee ? ` • ${c.vendor_or_payee}` : ""}
                    </p>
                    {c.status === "Rejected" && c.rejection_reason && (
                      <p className="text-xs text-rose-400 flex items-center gap-1">
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Rejected: {c.rejection_reason}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 sm:flex-col sm:items-end justify-between shrink-0">
                    <span className={`text-base font-semibold font-mono ${textHeader}`}>{inr.format(c.amount)}</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {c.receipt_url && (
                        <button
                          onClick={() => setPreviewReceipt(c.receipt_url!)}
                          className="text-[11px] px-2 py-1 rounded border border-zinc-700 hover:border-amber-500 text-zinc-300 cursor-pointer flex items-center gap-1"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Receipt</span>
                        </button>
                      )}
                      {(c.status === "Draft" || c.status === "Rejected") && (
                        <button
                          onClick={() => {
                            setEditingClaimId(c.id);
                            setAmount(String(c.amount));
                            setCategoryId(c.category_id ? String(c.category_id) : "");
                            setTitle(c.title);
                            setExpenseDate(c.expense_date);
                            setPaymentMode(c.payment_mode);
                            setReceiptUrl(c.receipt_url || "");
                            setVendorOrPayee(c.vendor_or_payee || "");
                            setBillNo(c.bill_no || "");
                            setDescription(c.description || "");
                            onTabChange("add_expense");
                          }}
                          className="text-[11px] px-2.5 py-1 rounded bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] font-semibold cursor-pointer"
                        >
                          {c.status === "Rejected" ? "Edit & Resubmit" : "Edit"}
                        </button>
                      )}
                      {c.status === "Draft" && (
                        <>
                          <button
                            onClick={() => handleClaimAction(c.id, "submit")}
                            className="text-[11px] px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-semibold cursor-pointer"
                          >
                            Submit
                          </button>
                          <button
                            onClick={() => handleClaimAction(c.id, "cancel")}
                            className="text-[11px] p-1 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 cursor-pointer"
                            title="Delete Draft"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: REIMBURSEMENTS & ADVANCES */}
      {activeTab === "reimbursements" && (
        <div className="space-y-4">
          <div className={`${AVEN_SURFACES.card} p-3 sm:p-4 space-y-4`}>
            <SectionHeader
              title={
                <span className="inline-flex items-center gap-2">
                  <BadgeIndianRupee className="w-4 h-4 text-emerald-500" />
                  <span>Reimbursement History &amp; Vouchers</span>
                </span>
              }
            />
            {reimbursements.length === 0 ? (
              <p className={AVEN_TYPOGRAPHY.secondary + " py-8 text-center"}>No reimbursement payouts recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] leading-[20px] text-left">
                  <thead className={`border-b border-zinc-200 dark:border-zinc-800 ${AVEN_TYPOGRAPHY.tableHeader}`}>
                    <tr>
                      <th className="py-2.5 pr-3 font-medium">Voucher No</th>
                      <th className="py-2.5 pr-3 font-medium">Date</th>
                      <th className="py-2.5 pr-3 font-medium">Claim No</th>
                      <th className="py-2.5 pr-3 font-medium">Mode / UTR</th>
                      <th className="py-2.5 text-right font-medium">Amount</th>
                      <th className="py-2.5 pl-3 text-right font-medium">Receipt / Voucher</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/60">
                    {reimbursements.map((r) => {
                      const payDate = r.payment_date || r.paid_date || "";
                      const voucherNo = r.voucher_no || r.reimbursement_no || "";
                      const isRev = r.reversal_status === "Reversed";
                      return (
                        <tr key={r.id}>
                          <td className="py-2.5 pr-3 font-mono text-[12px]">{voucherNo || `RV-${r.id}`}</td>
                          <td className="py-2.5 pr-3 tabular-nums">{formatDisplayDate(payDate)}</td>
                          <td className="py-2.5 pr-3 font-medium text-[#52525B] dark:text-[#A1A1AA] tabular-nums">
                            {r.claim_no || `#${r.expense_claim_id || r.claim_id}`}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span>{r.payment_mode}</span>
                            {r.reference_no ? <span className={`ml-1.5 font-mono text-[11px] ${textMuted}`}>({r.reference_no})</span> : null}
                          </td>
                          <td className={`py-2.5 text-right font-medium tabular-nums ${isRev ? "line-through opacity-60" : ""}`}>
                            {formatINR(r.amount)}
                          </td>
                          <td className="py-2.5 pl-3 text-right whitespace-nowrap space-x-1.5">
                            {voucherNo && (
                              <a
                                href={`/api/expenses/reimbursements?action=voucher_pdf&voucherNo=${encodeURIComponent(voucherNo)}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D4D4D8] dark:border-[#38383D] text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
                              >
                                <Download className="w-3 h-3" />
                                <span>RV PDF</span>
                              </a>
                            )}
                            {isRev ? (
                              <span className="text-[11px] text-rose-500 font-medium">Reversed</span>
                            ) : r.acknowledged_by_employee ? (
                              <span className="text-[11px] text-emerald-500 font-medium">Acknowledged</span>
                            ) : (
                              <button
                                type="button"
                                disabled={ackingId === r.id}
                                onClick={() => void handleAcknowledgeReimbursement(r.id)}
                                className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 text-[11px] font-medium cursor-pointer"
                              >
                                {ackingId === r.id ? "Saving..." : "Acknowledge"}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className={`${AVEN_SURFACES.card} p-3 sm:p-4 space-y-3`}>
            <SectionHeader title="Employee Imprest &amp; Advances" />
            {advances.length === 0 ? (
              <p className={AVEN_TYPOGRAPHY.secondary + " py-4 text-center"}>No employee advances issued.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] leading-[20px] text-left">
                  <thead className={`border-b border-zinc-200 dark:border-zinc-800 ${AVEN_TYPOGRAPHY.tableHeader}`}>
                    <tr>
                      <th className="py-2 pr-3 font-medium">Advance No</th>
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Purpose</th>
                      <th className="py-2 pr-3 text-right font-medium">Issued</th>
                      <th className="py-2 pr-3 text-right font-medium">Adjusted</th>
                      <th className="py-2 pr-3 text-right font-medium">Returned</th>
                      <th className="py-2 pr-3 text-right font-medium">Pending Balance</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/60">
                    {advances.map((a) => {
                      const bal = a.status === "Reversed" ? 0 : Math.max(0, Number(a.amount || 0) - Number(a.adjusted_amount || 0) - Number(a.returned_amount || 0));
                      return (
                        <tr key={a.id}>
                          <td className="py-2 pr-3 font-mono text-[12px]">{a.advance_no}</td>
                          <td className="py-2 pr-3 tabular-nums">{formatDisplayDate(a.issue_date)}</td>
                          <td className="py-2 pr-3">{a.purpose || "Imprest Advance"}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatINR(a.amount)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatINR(a.adjusted_amount || 0)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatINR(a.returned_amount || 0)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums font-semibold">{formatINR(bal)}</td>
                          <td className="py-2 text-[12px]">{a.status}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: NOTIFICATIONS */}
      {activeTab === "notifications" && (
        <div className={`${AVEN_SURFACES.card} p-3 sm:p-4 space-y-4`}>
          <SectionHeader
            title={`Notifications (${notifications.length})`}
            actions={
              unreadCount > 0 ? (
                <button
                  onClick={() => handleMarkNotifRead()}
                  className="text-[12px] px-3 py-1.5 rounded-[6px] bg-[#F4F4F5] dark:bg-[#202023] text-[#52525B] dark:text-[#A1A1AA] dark:text-[#52525B] dark:text-[#A1A1AA] border border-[#D4D4D8] dark:border-[#38383D] font-medium cursor-pointer"
                >
                  Mark all read
                </button>
              ) : undefined
            }
          />
          {notifications.length === 0 ? (
            <p className={AVEN_TYPOGRAPHY.secondary + " py-8 text-center"}>You have no notifications.</p>
          ) : (
            <div className="space-y-2">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => !n.is_read && handleMarkNotifRead(n.id)}
                  className={`p-3.5 rounded-[6px] border ${subCardBg} ${!n.is_read ? "border-[#D4D4D8] dark:border-[#38383D]" : ""} cursor-pointer`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[13px] leading-[20px] font-medium ${textHeader}`}>{n.title}</span>
                    <span className={`text-[12px] leading-[18px] tabular-nums shrink-0 ${textMuted}`}>{formatDisplayTimestamp(n.created_at)}</span>
                  </div>
                  <p className={`text-[12px] leading-[18px] mt-1 ${textMuted}`}>{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: MY PROFILE */}
      {activeTab === "profile" && (
        <div className={`${AVEN_SURFACES.card} p-4 sm:p-5 max-w-xl space-y-4`}>
          <div className="flex items-center gap-3 border-b pb-4 border-zinc-200 dark:border-zinc-800">
            <div className="w-11 h-11 rounded-full bg-[#F4F4F5] dark:bg-[#202023] border border-[#D4D4D8] dark:border-[#38383D] flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] dark:text-[#52525B] dark:text-[#A1A1AA]">
              <UserIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className={`${AVEN_TYPOGRAPHY.sectionHeading} ${textHeader}`}>{profile?.full_name || currentUser?.name}</h2>
              <p className={AVEN_TYPOGRAPHY.secondary}>{profile?.email || currentUser?.email}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
            <div className={`p-3 rounded-[6px] border ${subCardBg}`}>
              <p className={AVEN_TYPOGRAPHY.secondary}>Permanent Employee ID</p>
              <p className="font-medium text-[#52525B] dark:text-[#A1A1AA] dark:text-[#52525B] dark:text-[#A1A1AA] mt-0.5 tabular-nums">{profile?.employee_id || "Pending Assignment"}</p>
            </div>
            <div className={`p-3 rounded-[6px] border ${subCardBg}`}>
              <p className={AVEN_TYPOGRAPHY.secondary}>Role</p>
              <p className={`font-medium mt-0.5 ${textHeader}`}>{profile?.role || currentUser?.role}</p>
            </div>
            <div className={`p-3 rounded-[6px] border ${subCardBg}`}>
              <p className={AVEN_TYPOGRAPHY.secondary}>Designation</p>
              <p className={`font-medium mt-0.5 ${textHeader}`}>{profile?.designation || "—"}</p>
            </div>
            <div className={`p-3 rounded-[6px] border ${subCardBg}`}>
              <p className={AVEN_TYPOGRAPHY.secondary}>Department</p>
              <p className={`font-medium mt-0.5 ${textHeader}`}>{profile?.department || "—"}</p>
            </div>
            <div className={`p-3 rounded-[6px] border ${subCardBg}`}>
              <p className={AVEN_TYPOGRAPHY.secondary}>Joining Date</p>
              <p className={`font-medium mt-0.5 tabular-nums ${textHeader}`}>{formatDisplayDate(profile?.joining_date)}</p>
            </div>
            <div className={`p-3 rounded-[6px] border ${subCardBg}`}>
              <p className={AVEN_TYPOGRAPHY.secondary}>Phone</p>
              <p className={`font-medium mt-0.5 tabular-nums ${textHeader}`}>{profile?.mobile || profile?.phone || "—"}</p>
            </div>
          </div>

          <div className="pt-2">
            <PasskeyManagementCard theme={theme} />
          </div>
        </div>
      )}

      {/* Receipt Preview Modal */}
      {previewReceipt && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setPreviewReceipt(null)}
        >
          <div className="bg-zinc-900 border border-zinc-700 rounded-xl max-w-2xl w-full p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-white">Receipt Preview</span>
              <button onClick={() => setPreviewReceipt(null)} className="text-xs text-[#52525B] dark:text-[#A1A1AA] cursor-pointer">
                Close
              </button>
            </div>
            {previewReceipt.startsWith("data:application/pdf") || previewReceipt.toLowerCase().endsWith(".pdf") ? (
              <iframe src={previewReceipt} className="w-full h-[65vh] rounded border border-zinc-800 bg-white" />
            ) : (
              <img src={previewReceipt} alt="Receipt" className="max-h-[65vh] mx-auto rounded object-contain" />
            )}
          </div>
        </div>
      )}

      {reportDialogOpen && (
        <ReportExportShareDialog
          isOpen={reportDialogOpen}
          onClose={() => setReportDialogOpen(false)}
          theme={theme}
          currentUser={currentUser}
          module="expenses"
          reportOptions={[
            { value: "expense_register", label: "Employee Expense & Reimbursement Register" },
          ]}
          defaultReportType="expense_register"
          onEmailReport={onEmailReport}
        />
      )}
    </div>
  );
}
