"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import { hasPermission } from "../lib/permissions";
import DataPaginationBar from "./DataPaginationBar";
import ReconciliationReviewModal from "./ReconciliationReviewModal";
import ActionOverflowMenu from "./ActionOverflowMenu";
import CompactFilterPopover from "./CompactFilterPopover";
import ContextualReportMenu from "./ContextualReportMenu";
import {
  CostingValidationError,
  computeOrderItemCosting,
  computeOrderTotals,
  normalizeOrderProductName,
  round2,
} from "../lib/finance-costing";
import {
  TrendingUp,
  Briefcase,
  IndianRupee,
  Receipt,
  BadgeIndianRupee,
  Landmark,
  Users,
  FileSpreadsheet,
  Calendar,
  Plus,
  CheckCircle2,
  XCircle,
  Download,
  RefreshCw,
  ArrowRightLeft,
  FileText,
  AlertCircle,
  Search,
  Edit3,
  Trash2,
  ChevronDown,
  ChevronUp,
  UserPlus,
  X,
  Share2,
} from "lucide-react";
import { Client, Quotation, User } from "../lib/types";
import { useRegisterModuleRefresh } from "../contexts/SystemRefreshContext";
import { inr } from "../lib/vba-engine";
import { useFinancialYear } from "../contexts/FinancialYearContext";
import { formatFYLabel, getCurrentBusinessDate, listAvailableFYs } from "../lib/financial-year";
import { PageHeader } from "./ui/page-header";
import { MetricCard, MetricGroup } from "./ui/metric-card";
import { formatINR } from "../lib/format";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const ReportExportShareDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });
const LazyWhatsAppQuickShareModal = dynamic(() => import("./WhatsAppQuickShareModal"), { ssr: false });
const AccountingLedgerPanel = dynamic(() => import("./AccountingLedgerPanel"), { ssr: false });
const OrderWorkspaceModal = dynamic(() => import("./OrderWorkspaceModal"), { ssr: false });
const PaymentFollowupsPanel = dynamic(() => import("./PaymentFollowupsPanel"), { ssr: false });
const BankingReconciliationPanel = dynamic(() => import("./BankingReconciliationPanel"), { ssr: false });
const CustomerSupplier360Drawer = dynamic(() => import("./finance/CustomerSupplier360Drawer"), { ssr: false });
const FinanceInsightsHub = dynamic(() => import("./finance/FinanceInsightsHub"), { ssr: false });
const PaymentReceiptPreviewModal = dynamic(() => import("./finance/PaymentReceiptPreviewModal"), { ssr: false });
const SmartAllocationPreviewPanel = dynamic(() => import("./finance/SmartAllocationPreviewPanel"), { ssr: false });
const FINANCE_ENHANCEMENTS_ENABLED = process.env.NEXT_PUBLIC_FINANCE_ENHANCEMENTS !== "false";

export type FinanceTab =
  | "dashboard"
  | "orders"
  | "payments"
  | "followups"
  | "expenses"
  | "reimbursements"
  | "accounts"
  | "accounting"
  | "employees"
  | "reports";

interface FinanceOperationsViewProps {
  currentUser: User | null;
  quotations: Quotation[];
  theme?: "dark" | "light";
  enableReporting?: boolean;
  initialTab?: string;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string }) => void;
  onOpenAddEmployee?: () => void;
  onOpenChallanModule?: (orderId: string) => void;
  onOpenPurchaseModule?: (orderId: string) => void;
  recoveredFinancePayload?: any;
  onFinanceRecoveryChange?: (payload: any | null) => void;
  onClearRecoveredFinance?: () => void;
}

interface OrderItemDraft {
  product_name: string;
  category: string;
  qty: number;
  selling_price: number;
  manufacturing_cost_unit: number;
  manufacturing_cost: number;
  preserve_total_manufacturing_cost?: boolean;
  installation_cost: number;
  other_cost: number;
}

export default function FinanceOperationsView({
  currentUser,
  quotations,
  theme = "dark",
  enableReporting = true,
  initialTab,
  onEmailReport,
  onOpenAddEmployee,
  onOpenChallanModule,
  onOpenPurchaseModule,
  recoveredFinancePayload,
  onFinanceRecoveryChange,
  onClearRecoveredFinance,
}: FinanceOperationsViewProps) {
  const isDark = theme === "dark";
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [waReminderOrder, setWaReminderOrder] = useState<any | null>(null);
  const [workspaceOrderId, setWorkspaceOrderId] = useState<string | null>(null);
  const [expandedPayOrders, setExpandedPayOrders] = useState<Record<string, boolean>>({});
  const [drawer360, setDrawer360] = useState<{ open: boolean; mode: "customer" | "supplier" | "timeline"; entityKey: string }>({ open: false, mode: "customer", entityKey: "" });
  const [insightsHubState, setInsightsHubState] = useState<{ open: boolean; tab: "ageing" | "attention" | "cashflow" | "monthend" | "milestones"; orderTotal?: number; received?: number }>({ open: false, tab: "ageing" });
  const [receiptPreviewPaymentId, setReceiptPreviewPaymentId] = useState<string | null>(null);
  const canViewFinanceDashboard = hasPermission(currentUser, "finance.dashboard");
  const canOpenFinanceReports =
    Boolean(enableReporting) &&
    (hasPermission(currentUser, "reports.view") ||
      hasPermission(currentUser, "reports.export") ||
      hasPermission(currentUser, "finance.reports"));
  const { selectedFY, setSelectedFY, currentFY, resetToCurrentFY } = useFinancialYear();

  const [activeTab, setActiveTab] = useState<FinanceTab>(() => {
    if (
      initialTab &&
      ["dashboard", "orders", "payments", "followups", "expenses", "reimbursements", "accounts", "accounting", "employees", "reports"].includes(initialTab)
    ) {
      if (initialTab !== "dashboard" || hasPermission(currentUser, "finance.dashboard")) {
        return initialTab as FinanceTab;
      }
    }
    if (hasPermission(currentUser, "finance.dashboard")) return "dashboard";
    if (hasPermission(currentUser, "finance.orders")) return "orders";
    if (hasPermission(currentUser, "finance.payments")) return "payments";
    if (hasPermission(currentUser, "expenses.view")) return "expenses";
    return "reports";
  });

  useEffect(() => {
    if (
      initialTab &&
      ["dashboard", "orders", "payments", "followups", "expenses", "reimbursements", "accounts", "accounting", "employees", "reports"].includes(initialTab)
    ) {
      if (initialTab !== "dashboard" || hasPermission(currentUser, "finance.dashboard")) {
        setActiveTab(initialTab as FinanceTab);
      }
    }
  }, [initialTab, currentUser]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const setNotice = useCallback((n: { type: "ok" | "err"; text: string } | null) => {
    if (!n) return;
    if (n.type === "ok") notify.success(n.text);
    else notify.error(n.text);
  }, []);
  const reqSeqRef = useRef(0);

  // Data States
  const [dash, setDash] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [claims, setClaims] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [reimbursements, setReimbursements] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [clients, setClients] = useState<Client[]>([]);

  // Orders Filter & Pagination
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("ALL");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState("ALL");
  const [orderSort, setOrderSort] = useState<"date_desc" | "date_asc" | "value_desc" | "outstanding_desc">("date_desc");
  const [orderPage, setOrderPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(25);
  const [reconModalOpen, setReconModalOpen] = useState(false);

  // Add / Edit Order Modal
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [orderModalError, setOrderModalError] = useState<string | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editingOrderVersion, setEditingOrderVersion] = useState<number | null>(null);
  const orderIdemKeyRef = useRef<string | null>(null);
  const savingOrderRef = useRef(false);
  const payIdemKeyRef = useRef<string | null>(null);
  const reimbIdemKeyRef = useRef<string | null>(null);
  const [orderMode, setOrderMode] = useState<"quotation" | "manual">("quotation");
  const [quoteSearch, setQuoteSearch] = useState("");
  const [selectedQuoteId, setSelectedQuoteId] = useState("");
  const [selectedQuoteSnapshot, setSelectedQuoteSnapshot] = useState<any>(null);

  const [ordClientId, setOrdClientId] = useState("");
  const [ordClientName, setOrdClientName] = useState("");
  const [ordClientContact, setOrdClientContact] = useState("");
  const [ordClientEmail, setOrdClientEmail] = useState("");
  const [ordClientGstin, setOrdClientGstin] = useState("");
  const [ordClientAddress, setOrdClientAddress] = useState("");
  const [ordClientState, setOrdClientState] = useState("27-Maharashtra");

  const [ordQuotationNo, setOrdQuotationNo] = useState("");
  const [ordDate, setOrdDate] = useState(getCurrentBusinessDate());
  const [ordProjectName, setOrdProjectName] = useState("");
  const [ordProjectDesc, setOrdProjectDesc] = useState("");
  const [ordCustPoNo, setOrdCustPoNo] = useState("");
  const [ordCustPoDate, setOrdCustPoDate] = useState("");
  const [ordDueDate, setOrdDueDate] = useState("");
  const [ordCompletionDate, setOrdCompletionDate] = useState("");
  const [ordStatus, setOrdStatus] = useState("Confirmed");
  const [ordRemarks, setOrdRemarks] = useState("");

  const [ordGstRate, setOrdGstRate] = useState(18);
  const [ordPiNo, setOrdPiNo] = useState("");
  const [ordTiNo, setOrdTiNo] = useState("");
  const [ordInvoiceStatus, setOrdInvoiceStatus] = useState("Not Generated");
  const [ordItems, setOrdItems] = useState<OrderItemDraft[]>([
    { product_name: "", category: "Automation", qty: 1, selling_price: 0, manufacturing_cost_unit: 0, manufacturing_cost: 0, preserve_total_manufacturing_cost: false, installation_cost: 0, other_cost: 0 },
  ]);

  const [showMaintenance, setShowMaintenance] = useState(false);
  const [maintRequired, setMaintRequired] = useState(false);
  const [maintType, setMaintType] = useState("AMC");
  const [maintStart, setMaintStart] = useState("");
  const [maintEnd, setMaintEnd] = useState("");
  const [maintRevenue, setMaintRevenue] = useState("0");
  const [maintCost, setMaintCost] = useState("0");
  const [savingOrder, setSavingOrder] = useState(false);

  // Payment Form
  const [payOrderId, setPayOrderId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(getCurrentBusinessDate());
  const [payMode, setPayMode] = useState("NEFT");
  const [payType, setPayType] = useState("Advance");
  const [payAccountId, setPayAccountId] = useState("");
  const [payTds, setPayTds] = useState("0");
  const [payRetention, setPayRetention] = useState("0");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [recordPaymentModalOpen, setRecordPaymentModalOpen] = useState(false);
  const [payUserEdited, setPayUserEdited] = useState(false);
  const hadDirtyFinanceRef = useRef(false);

  useEffect(() => {
    if (!onFinanceRecoveryChange) return;
    const orderDirty =
      orderModalOpen &&
      Boolean(
        ordClientName.trim() ||
          ordProjectName.trim() ||
          ordCustPoNo.trim() ||
          ordRemarks.trim() ||
          ordItems.some((it) => it.product_name.trim() || Number(it.selling_price) > 0)
      );
    const paymentDirty =
      recordPaymentModalOpen &&
      payUserEdited &&
      Boolean(payAmount.trim() || payRef.trim() || payNotes.trim());
    if (!orderDirty && !paymentDirty) {
      if (hadDirtyFinanceRef.current) {
        hadDirtyFinanceRef.current = false;
        onFinanceRecoveryChange(null);
      }
      return;
    }
    hadDirtyFinanceRef.current = true;
    onFinanceRecoveryChange({
      orderDraft: orderDirty
        ? {
            editingOrderId,
            orderMode,
            selectedQuoteId,
            ordClientId,
            ordClientName,
            ordClientContact,
            ordClientEmail,
            ordClientGstin,
            ordClientAddress,
            ordClientState,
            ordQuotationNo,
            ordDate,
            ordProjectName,
            ordProjectDesc,
            ordCustPoNo,
            ordCustPoDate,
            ordDueDate,
            ordStatus,
            ordRemarks,
            ordGstRate,
            ordItems,
          }
        : null,
      paymentDraft: paymentDirty
        ? {
            payOrderId,
            payAmount,
            payDate,
            payMode,
            payType,
            payAccountId,
            payRef,
            payNotes,
          }
        : null,
    });
  }, [
    orderModalOpen,
    editingOrderId,
    orderMode,
    selectedQuoteId,
    ordClientId,
    ordClientName,
    ordClientContact,
    ordClientEmail,
    ordClientGstin,
    ordClientAddress,
    ordClientState,
    ordQuotationNo,
    ordDate,
    ordProjectName,
    ordProjectDesc,
    ordCustPoNo,
    ordCustPoDate,
    ordDueDate,
    ordStatus,
    ordRemarks,
    ordGstRate,
    ordItems,
    payOrderId,
    payAmount,
    payDate,
    payMode,
    payType,
    payAccountId,
    payRef,
    payNotes,
    recordPaymentModalOpen,
    payUserEdited,
    onFinanceRecoveryChange,
  ]);

  useEffect(() => {
    if (!recoveredFinancePayload || typeof recoveredFinancePayload !== "object") return;
    const od = recoveredFinancePayload.orderDraft;
    if (od && typeof od === "object") {
      if (od.editingOrderId !== undefined) setEditingOrderId(od.editingOrderId);
      if (od.orderMode) setOrderMode(od.orderMode);
      if (od.selectedQuoteId !== undefined) setSelectedQuoteId(String(od.selectedQuoteId || ""));
      if (od.ordClientId !== undefined) setOrdClientId(String(od.ordClientId || ""));
      if (od.ordClientName !== undefined) setOrdClientName(String(od.ordClientName || ""));
      if (od.ordClientContact !== undefined) setOrdClientContact(String(od.ordClientContact || ""));
      if (od.ordClientEmail !== undefined) setOrdClientEmail(String(od.ordClientEmail || ""));
      if (od.ordClientGstin !== undefined) setOrdClientGstin(String(od.ordClientGstin || ""));
      if (od.ordClientAddress !== undefined) setOrdClientAddress(String(od.ordClientAddress || ""));
      if (od.ordClientState) setOrdClientState(String(od.ordClientState));
      if (od.ordQuotationNo !== undefined) setOrdQuotationNo(String(od.ordQuotationNo || ""));
      if (od.ordDate) setOrdDate(String(od.ordDate));
      if (od.ordProjectName !== undefined) setOrdProjectName(String(od.ordProjectName || ""));
      if (od.ordProjectDesc !== undefined) setOrdProjectDesc(String(od.ordProjectDesc || ""));
      if (od.ordCustPoNo !== undefined) setOrdCustPoNo(String(od.ordCustPoNo || ""));
      if (od.ordCustPoDate !== undefined) setOrdCustPoDate(String(od.ordCustPoDate || ""));
      if (od.ordDueDate !== undefined) setOrdDueDate(String(od.ordDueDate || ""));
      if (od.ordStatus) setOrdStatus(String(od.ordStatus));
      if (od.ordRemarks !== undefined) setOrdRemarks(String(od.ordRemarks || ""));
      if (od.ordGstRate !== undefined) setOrdGstRate(Number(od.ordGstRate) || 18);
      if (Array.isArray(od.ordItems) && od.ordItems.length > 0) setOrdItems(od.ordItems);
      setActiveTab("orders");
      setOrderModalOpen(true);
    }
    const pd = recoveredFinancePayload.paymentDraft;
    if (pd && typeof pd === "object") {
      if (pd.payOrderId !== undefined) setPayOrderId(String(pd.payOrderId || ""));
      if (pd.payAmount !== undefined) setPayAmount(String(pd.payAmount || ""));
      if (pd.payDate) setPayDate(String(pd.payDate));
      if (pd.payMode) setPayMode(String(pd.payMode));
      if (pd.payType) setPayType(String(pd.payType));
      if (pd.payAccountId !== undefined) setPayAccountId(String(pd.payAccountId || ""));
      if (pd.payRef !== undefined) setPayRef(String(pd.payRef || ""));
      if (pd.payNotes !== undefined) setPayNotes(String(pd.payNotes || ""));
      setPayUserEdited(true);
      if (!od) {
        setActiveTab("payments");
        setRecordPaymentModalOpen(true);
      }
    }
    onClearRecoveredFinance?.();
  }, [recoveredFinancePayload, onClearRecoveredFinance]);

  // Expense Filters & Modals
  const [expenseFilter, setExpenseFilter] = useState("ALL");
  const [expenseSearch, setExpenseSearch] = useState("");
  const [rejectModalClaim, setRejectModalClaim] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [reimburseModalClaim, setReimburseModalClaim] = useState<any | null>(null);
  const [reimbAccountId, setReimbAccountId] = useState("");
  const [reimbMode, setReimbMode] = useState("UPI");
  const [reimbAmount, setReimbAmount] = useState("");
  const [reimbRef, setReimbRef] = useState("");
  const [reimbDate, setReimbDate] = useState(getCurrentBusinessDate());
  const [selectedBatchIds, setSelectedBatchIds] = useState<Record<string, boolean>>({});
  const [advances, setAdvances] = useState<any[]>([]);
  const [advUserId, setAdvUserId] = useState("");
  const [advAmount, setAdvAmount] = useState("");
  const [advPurpose, setAdvPurpose] = useState("");
  const [advMode, setAdvMode] = useState("Bank Transfer");
  const [advAccountId, setAdvAccountId] = useState("");
  const [cashVerifications, setCashVerifications] = useState<any[]>([]);
  const [cvAccountId, setCvAccountId] = useState("");
  const [cvPhysicalCount, setCvPhysicalCount] = useState("");
  const [cvNotes, setCvNotes] = useState("");

  const [directExpTitle, setDirectExpTitle] = useState("");
  const [directExpPaidTo, setDirectExpPaidTo] = useState("");
  const [directExpAmount, setDirectExpAmount] = useState("");
  const [directExpCatName, setDirectExpCatName] = useState("Material");
  const [directExpDate, setDirectExpDate] = useState(getCurrentBusinessDate());
  const [submittingDirectExp, setSubmittingDirectExp] = useState(false);
  const submittingDirectExpRef = useRef(false);
  const [directExpError, setDirectExpError] = useState<string | null>(null);

  // Accounts & Ledger
  const [newAccName, setNewAccName] = useState("");
  const [newAccType, setNewAccType] = useState("Bank");
  const [newAccOpening, setNewAccOpening] = useState("0");
  const [txType, setTxType] = useState("Income");
  const [txAccountId, setTxAccountId] = useState("");
  const [txAmount, setTxAmount] = useState("");
  const [txDate, setTxDate] = useState(getCurrentBusinessDate());
  const [txDesc, setTxDesc] = useState("");

  // Employee Edit Modal
  const [editingEmployee, setEditingEmployee] = useState<any | null>(null);
  const [empDesignation, setEmpDesignation] = useState("");
  const [empDepartment, setEmpDepartment] = useState("");
  const [empMobile, setEmpMobile] = useState("");
  const [empStatus, setEmpStatus] = useState("Active");

  // Reports
  const [reportType, setReportType] = useState("order_register");
  const [reportData, setReportData] = useState<{ headers: string[]; keys: string[]; rows: any[] } | null>(null);

  const [previewReceipt, setPreviewReceipt] = useState<string | null>(null);
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<any | null>(null);
  const [deletePaymentReason, setDeletePaymentReason] = useState("");
  const [deletePaymentBusy, setDeletePaymentBusy] = useState(false);

  const isAdminUser =
    currentUser?.role === "Admin" ||
    String((currentUser as any)?.roleSlug || "").toLowerCase() === "admin";

  // Hide only explicitly linked zero-net reversal pairs from ordinary operational lists.
  // Genuine refunds, unlinked negative rows, and valid posted entries remain 100% visible.
  const operationalPayments = useMemo(() => {
    const byId = new Map<string, any>();
    for (const p of payments) {
      if (p?.id) byId.set(String(p.id), p);
    }
    const neutralizedIds = new Set<string>();
    for (const rev of payments) {
      const origId = String(rev?.reversal_of_id || "").trim();
      if (!origId) continue;
      const orig = byId.get(origId);
      if (!orig) continue;
      const revStatus = String(rev.status || "");
      const origStatus = String(orig.status || "");
      if (origStatus === "Reversed" && (revStatus === "Reversal" || revStatus === "Posted")) {
        const net = Number(orig.amount || 0) + Number(rev.amount || 0);
        if (Math.abs(net) < 0.01) {
          neutralizedIds.add(String(orig.id));
          neutralizedIds.add(String(rev.id));
        }
      }
    }
    return payments.filter((p) => !neutralizedIds.has(String(p.id)));
  }, [payments]);

  const openRecordPaymentModal = useCallback((orderId?: string, suggestedAmt?: number) => {
    setPayUserEdited(false);
    if (orderId !== undefined) {
      setPayOrderId(orderId);
    }
    if (suggestedAmt !== undefined && suggestedAmt > 0) {
      setPayAmount(String(suggestedAmt));
    } else {
      setPayAmount("");
    }
    setRecordPaymentModalOpen(true);
  }, []);

  const closeRecordPaymentModal = useCallback(() => {
    if (paySubmitting) return;
    setRecordPaymentModalOpen(false);
    setPayUserEdited(false);
    setPayAmount("");
    setPayRef("");
    setPayNotes("");
  }, [paySubmitting]);

  // AVEN360 V3.4 Precision Platinum & Obsidian Tokens
  const cardBg = isDark
    ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]";
  const subCardBg = isDark
    ? "bg-[#232A31] border-[#373F48]"
    : "bg-[#F4F6F8] border-[#AAB1BA]";
  const inputCls = isDark
    ? "bg-[#111418] border-[#373F48] text-[#F1F3F5] placeholder-[#AAB5C1] focus:border-[#E7EDF2] focus:outline-none"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] placeholder-[#62676D] focus:border-[#080808] focus:outline-none";
  const textMuted = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";
  const textHeader = isDark ? "text-[#F1F3F5]" : "text-[#17191C]";
  const borderCol = isDark ? "border-[#373F48]" : "border-[#AAB1BA]";

  const canApprove =
    currentUser?.role === "Admin" || currentUser?.permissions?.includes("expenses.approve");
  const canReimburse =
    currentUser?.role === "Admin" ||
    currentUser?.permissions?.includes("expenses.reimburse") ||
    currentUser?.role === "Accounts";
  const canExport =
    currentUser?.role === "Admin" ||
    currentUser?.permissions?.includes("finance.export") ||
    currentUser?.role === "Accounts";

  const availableFYs = useMemo(() => {
    const dates = [
      ...quotations.map((q) => q.date || ""),
      ...orders.map((o) => String(o.order_date || "").slice(0, 10)),
    ].filter(Boolean);
    return listAvailableFYs(dates, currentFY);
  }, [quotations, orders, currentFY]);

  const loadFinanceData = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const fyQ = encodeURIComponent(selectedFY);
      const [
        dRes,
        oRes,
        pRes,
        eRes,
        cRes,
        rRes,
        aRes,
        empRes,
        cliRes,
        advRes,
        cvRes,
      ] = await Promise.all([
        canViewFinanceDashboard
          ? fetch(`/api/finance/dashboard?fy=${fyQ}`, { cache: "no-store" })
          : Promise.resolve(new Response(null, { status: 403 })),
        fetch(`/api/finance/orders?fy=${fyQ}`, { cache: "no-store" }),
        fetch(`/api/finance/payments?fy=${fyQ}`, { cache: "no-store" }),
        fetch(`/api/expenses?fy=${fyQ}&scope=all`, { cache: "no-store" }),
        fetch(`/api/expenses/categories`, { cache: "no-store" }),
        fetch(`/api/expenses/reimbursements?fy=${fyQ}`, { cache: "no-store" }),
        fetch(`/api/finance/accounts?fy=${fyQ}`, { cache: "no-store" }),
        fetch(`/api/employees`, { cache: "no-store" }),
        fetch(`/api/clients`, { cache: "no-store" }),
        fetch(`/api/expenses/advances?fy=${fyQ}`, { cache: "no-store" }),
        fetch(`/api/finance/cash-verification`, { cache: "no-store" }),
      ]);
      if (seq !== reqSeqRef.current) return;

      const [
        dashJson,
        ordersJson,
        payJson,
        expJson,
        catJson,
        reimbJson,
        accJson,
        empJson,
        cliJson,
        advJson,
        cvJson,
      ] = await Promise.all([
        dRes.json().catch(() => ({})),
        oRes.ok ? oRes.json().catch(() => ({})) : null,
        pRes.ok ? pRes.json().catch(() => ({})) : null,
        eRes.ok ? eRes.json().catch(() => ({})) : null,
        cRes.ok ? cRes.json().catch(() => ({})) : null,
        rRes.ok ? rRes.json().catch(() => ({})) : null,
        aRes.ok ? aRes.json().catch(() => ({})) : null,
        empRes.ok ? empRes.json().catch(() => ({})) : null,
        cliRes.ok ? cliRes.json().catch(() => null) : null,
        advRes.ok ? advRes.json().catch(() => ({})) : null,
        cvRes.ok ? cvRes.json().catch(() => ({})) : null,
      ]);
      if (seq !== reqSeqRef.current) return;

      if (dRes.ok) {
        setDash(dashJson);
      } else if (dRes.status !== 403) {
        setLoadError(dashJson?.error || `Dashboard request failed (${dRes.status})`);
      }
      if (oRes.ok && ordersJson) {
        setOrders(ordersJson.items || ordersJson.orders || []);
      } else if (!oRes.ok && oRes.status !== 403) {
        setLoadError(`Orders request failed (${oRes.status})`);
      }
      if (payJson) setPayments(payJson.items || payJson.payments || []);
      if (expJson) setClaims(expJson.items || expJson.claims || []);
      if (catJson) {
        const cats = catJson.items || catJson.categories || [];
        setCategories(cats);
        if (cats.length > 0) setDirectExpCatName((prev) => prev || cats[0].name);
      }
      if (reimbJson) setReimbursements(reimbJson.items || reimbJson.reimbursements || []);
      if (accJson) {
        const accs = accJson.accounts || [];
        setAccounts(accs);
        setTransactions(accJson.items || accJson.transactions || []);
        if (accs.length > 0) {
          const firstAcc = String(accs[0].id);
          setPayAccountId((prev) => prev || firstAcc);
          setReimbAccountId((prev) => prev || firstAcc);
          setTxAccountId((prev) => prev || firstAcc);
        }
      }
      if (empJson) setEmployees(empJson.items || empJson.employees || []);
      if (cliJson) setClients(Array.isArray(cliJson) ? cliJson : cliJson.items || []);
      if (advJson) setAdvances(advJson.items || []);
      if (cvJson) setCashVerifications(cvJson.items || []);
    } catch {
      if (seq === reqSeqRef.current) {
        setLoadError("Unable to reach Finance APIs. Please retry.");
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [selectedFY, canViewFinanceDashboard]);

  useEffect(() => {
    loadFinanceData();
  }, [loadFinanceData]);

  const loadReport = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/finance/reports?type=${encodeURIComponent(reportType)}&fy=${encodeURIComponent(selectedFY)}`,
        { cache: "no-store" }
      );
      if (res.ok) setReportData(await res.json());
    } catch {
      // ignore
    }
  }, [reportType, selectedFY]);

  useEffect(() => {
    if (activeTab === "reports") loadReport();
  }, [activeTab, loadReport]);

  useRegisterModuleRefresh("finance", async () => {
    await loadFinanceData();
    if (activeTab === "reports") {
      await loadReport();
    }
  });

  // Sorted & searchable quotations for "From Existing Quotation"
  const sortedQuotations = useMemo(() => {
    const q = quoteSearch.trim().toLowerCase();
    return [...quotations]
      .filter((item) => {
        if (!q) return true;
        return `${item.quotation_no || ""} ${item.client_name || ""} ${item.subject || ""}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => String(b.quotation_no || "").localeCompare(String(a.quotation_no || ""), undefined, { numeric: true }));
  }, [quotations, quoteSearch]);

  const openNewOrderModal = (mode: "quotation" | "manual") => {
    orderIdemKeyRef.current = null;
    savingOrderRef.current = false;
    setOrderModalError(null);
    setEditingOrderId(null);
    setEditingOrderVersion(null);
    setOrderMode(mode);
    setQuoteSearch("");
    setSelectedQuoteId("");
    setSelectedQuoteSnapshot(null);
    setOrdClientId("");
    setOrdClientName("");
    setOrdClientContact("");
    setOrdClientEmail("");
    setOrdClientGstin("");
    setOrdClientAddress("");
    setOrdClientState("27-Maharashtra");
    setOrdQuotationNo("");
    setOrdDate(getCurrentBusinessDate());
    setOrdProjectName("");
    setOrdProjectDesc("");
    setOrdCustPoNo("");
    setOrdCustPoDate("");
    setOrdDueDate("");
    setOrdCompletionDate("");
    setOrdStatus("Confirmed");
    setOrdRemarks("");
    setOrdGstRate(18);
    setOrdPiNo("");
    setOrdTiNo("");
    setOrdInvoiceStatus("Not Generated");
    setOrdItems([
      { product_name: "", category: "Automation", qty: 1, selling_price: 0, manufacturing_cost_unit: 0, manufacturing_cost: 0, preserve_total_manufacturing_cost: false, installation_cost: 0, other_cost: 0 },
    ]);
    setShowMaintenance(false);
    setMaintRequired(false);
    setMaintRevenue("0");
    setMaintCost("0");
    setOrderModalOpen(true);
  };

  const openEditOrderModal = (o: any) => {
    orderIdemKeyRef.current = null;
    savingOrderRef.current = false;
    setOrderModalError(null);
    setEditingOrderId(o.id);
    setEditingOrderVersion(o.version !== undefined && o.version !== null ? Number(o.version) : 1);
    setOrderMode(o.quotation_no ? "quotation" : "manual");
    setOrdClientId(o.client_id || "");
    setOrdClientName(o.client_name || "");
    setOrdQuotationNo(o.quotation_no || "");
    setOrdDate(String(o.order_date || "").slice(0, 10) || getCurrentBusinessDate());
    setOrdProjectName(o.project_name || "");
    setOrdProjectDesc(o.project_description || "");
    setOrdCustPoNo(o.customer_po_no || "");
    setOrdCustPoDate(o.customer_po_date ? String(o.customer_po_date).slice(0, 10) : "");
    setOrdDueDate(o.payment_due_date ? String(o.payment_due_date).slice(0, 10) : "");
    setOrdCompletionDate(o.completion_date ? String(o.completion_date).slice(0, 10) : "");
    setOrdStatus(o.order_status || "Confirmed");
    setOrdRemarks(o.remarks || "");
    setOrdGstRate(Number(o.gst_rate ?? 18));
    setOrdPiNo(o.pi_number || "");
    setOrdTiNo(o.tax_invoice_number || "");
    setOrdInvoiceStatus(o.invoice_status || "Not Generated");
    const mappedItems: OrderItemDraft[] = (o.items || []).map((it: any) => {
      const qtyVal = Number(it.qty || 1);
      const totalMfg = Number(it.manufacturing_cost || 0);
      const unitMfg =
        it.manufacturing_cost_unit !== undefined && it.manufacturing_cost_unit !== null
          ? Number(it.manufacturing_cost_unit)
          : qtyVal > 0
          ? round2(totalMfg / qtyVal)
          : 0;
      return {
        product_name: it.product_name || "",
        category: it.category || "Automation",
        qty: qtyVal,
        selling_price: Number(it.selling_price || 0),
        manufacturing_cost_unit: unitMfg,
        manufacturing_cost: totalMfg,
        preserve_total_manufacturing_cost: true,
        installation_cost: Number(it.installation_cost || 0),
        other_cost: Number(it.other_cost || 0),
      };
    });
    setOrdItems(
      mappedItems.length > 0
        ? mappedItems
        : [{ product_name: o.project_name || "", category: "Automation", qty: 1, selling_price: Number(o.basic_value || 0), manufacturing_cost_unit: 0, manufacturing_cost: 0, preserve_total_manufacturing_cost: false, installation_cost: 0, other_cost: 0 }]
    );
    setMaintRequired(Boolean(o.maintenance?.required));
    setShowMaintenance(Boolean(o.maintenance?.required));
    setMaintType(o.maintenance?.maintenance_type || "AMC");
    setMaintStart(o.maintenance?.start_date ? String(o.maintenance.start_date).slice(0, 10) : "");
    setMaintEnd(o.maintenance?.end_date ? String(o.maintenance.end_date).slice(0, 10) : "");
    setMaintRevenue(String(o.maintenance?.revenue ?? 0));
    setMaintCost(String(o.maintenance?.cost ?? 0));
    setOrderModalOpen(true);
  };

  const handleSelectQuotation = (qId: string) => {
    setSelectedQuoteId(qId);
    const q = quotations.find((x) => String(x.id) === qId || x.quotation_no === qId);
    if (!q) return;
    setSelectedQuoteSnapshot(q);
    setOrdQuotationNo(q.quotation_no || "");
    setOrdClientName(String(q.client_name || "").replace(/\s+/g, " ").trim().slice(0, 255));
    setOrdClientContact(q.client_contact || "");
    setOrdClientEmail(q.client_email || "");
    setOrdClientGstin(q.client_gstin || "");
    setOrdClientAddress(q.client_address || "");
    setOrdProjectName(
      normalizeOrderProductName(
        q.product_type || q.subject || q.items?.[0]?.name || "Automation Order",
        255
      )
    );
    setOrdProjectDesc(q.subject || "");
    setOrdCustPoNo(q.client_po_no || "");
    setOrdCustPoDate(q.client_po_date || "");
    setOrdPiNo(q.pi_number || "");
    setOrdTiNo(q.tax_invoice_number || "");
    setOrdInvoiceStatus(q.tax_invoice_number ? "Tax Invoice Issued" : q.pi_number ? "PI Issued" : "Not Generated");

    // Match existing client ID without creating duplicates
    const matchedClient = clients.find(
      (c) => c.name.trim().toLowerCase() === (q.client_name || "").trim().toLowerCase()
    );
    setOrdClientId(matchedClient?.id || "");

    const qItems: OrderItemDraft[] = (q.items || []).map((it) => ({
      product_name: normalizeOrderProductName(it.name || "Product", 255),
      category: q.product_type || "Automation",
      qty: Number(it.qty || 1),
      selling_price: Number(it.price || 0),
      manufacturing_cost_unit: 0,
      manufacturing_cost: 0,
      preserve_total_manufacturing_cost: false,
      installation_cost: 0,
      other_cost: 0,
    }));
    if (qItems.length > 0) setOrdItems(qItems);
  };

  const handleSelectManualClient = (cId: string) => {
    setOrdClientId(cId);
    const c = clients.find((x) => x.id === cId);
    if (!c) return;
    setOrdClientName(c.name || "");
    setOrdClientContact(c.contact || "");
    setOrdClientEmail(c.email || "");
    setOrdClientGstin(c.gstin || "");
    setOrdClientAddress(c.address || "");
    setOrdClientState(c.place_of_supply || "27-Maharashtra");
  };

  const orderPreviewTotals = useMemo(() => {
    try {
      const computedItems = ordItems.map((it, idx) => computeOrderItemCosting(it, idx));
      const totals = computeOrderTotals(computedItems, ordGstRate);
      return {
        basic: totals.basic_value,
        cost: totals.direct_cost,
        gst: totals.gst_amount,
        total: totals.total_order_value,
        profit: totals.gross_profit,
        margin: totals.gross_profit_margin,
        error: null as string | null,
      };
    } catch (err: any) {
      return {
        basic: 0,
        cost: 0,
        gst: 0,
        total: 0,
        profit: 0,
        margin: 0,
        error: err instanceof CostingValidationError ? err.message : "Invalid numeric costing values.",
      };
    }
  }, [ordItems, ordGstRate]);

  const handleSaveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingOrderRef.current) return;

    const cleanClientName = ordClientName.replace(/\s+/g, " ").trim();
    const cleanProjectName = ordProjectName.replace(/\s+/g, " ").trim();
    if (!cleanClientName || !cleanProjectName) {
      const msg = "Client Name and Project Name are required.";
      setOrderModalError(msg);
      setNotice({ type: "err", text: msg });
      return;
    }
    if (cleanClientName.length > 255) {
      const msg = `Client Name must be 255 characters or fewer (currently ${cleanClientName.length}).`;
      setOrderModalError(msg);
      setNotice({ type: "err", text: msg });
      return;
    }
    if (cleanProjectName.length > 255) {
      const msg = `Project Name must be 255 characters or fewer (currently ${cleanProjectName.length}).`;
      setOrderModalError(msg);
      setNotice({ type: "err", text: msg });
      return;
    }
    if (orderPreviewTotals.error) {
      setOrderModalError(orderPreviewTotals.error);
      setNotice({ type: "err", text: orderPreviewTotals.error });
      return;
    }

    savingOrderRef.current = true;
    setSavingOrder(true);
    setOrderModalError(null);
    setNotice(null);

    if (!editingOrderId && !orderIdemKeyRef.current) {
      orderIdemKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `ord_${crypto.randomUUID()}`
          : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }
    const idemKey = !editingOrderId ? orderIdemKeyRef.current : null;

    try {
      const payload = {
        id: editingOrderId || undefined,
        idempotency_key: idemKey || undefined,
        expected_version: editingOrderId ? editingOrderVersion ?? undefined : undefined,
        client_id: ordClientId || null,
        client_name: cleanClientName,
        quotation_no: ordQuotationNo.trim() || null,
        quotation_snapshot: selectedQuoteSnapshot || null,
        order_date: ordDate,
        project_name: cleanProjectName,
        project_description: ordProjectDesc.trim() || null,
        customer_po_no: ordCustPoNo.trim() || null,
        customer_po_date: ordCustPoDate || null,
        payment_due_date: ordDueDate || null,
        completion_date: ordCompletionDate || null,
        order_status: ordStatus,
        remarks: ordRemarks.trim() || null,
        basic_value: orderPreviewTotals.basic,
        gst_rate: Number(ordGstRate || 0),
        pi_number: ordPiNo.trim() || null,
        tax_invoice_number: ordTiNo.trim() || null,
        invoice_status: ordInvoiceStatus,
        items: ordItems.map((it) => ({
          ...it,
          product_name: normalizeOrderProductName(it.product_name, 255),
        })),
        maintenance: maintRequired
          ? {
              required: true,
              maintenance_type: maintType,
              start_date: maintStart || null,
              end_date: maintEnd || null,
              revenue: Number(maintRevenue || 0),
              cost: Number(maintCost || 0),
            }
          : { required: false },
      };

      const res = await fetch("/api/finance/orders", {
        method: editingOrderId ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idemKey ? { "Idempotency-Key": idemKey } : {}),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!editingOrderId && res.status !== 409) {
          orderIdemKeyRef.current = null;
        }
        if (res.status === 409 && json.code === "CONCURRENCY_CONFLICT") {
          const msg = `${json.error || "Order was modified by another user."} Your unsaved inputs are preserved—close and reopen the order or copy your edits before retrying.`;
          setOrderModalError(msg);
          setNotice({ type: "err", text: msg });
          await loadFinanceData();
          return;
        }
        const msg = json.error || `Failed to save order (HTTP ${res.status}).`;
        setOrderModalError(msg);
        setNotice({ type: "err", text: msg });
        return;
      }
      orderIdemKeyRef.current = null;
      setOrderModalError(null);
      setNotice({
        type: "ok",
        text: editingOrderId ? "Order updated." : `Confirmed order ${json.order_no || ""} created.`,
      });
      setOrderModalOpen(false);
      await loadFinanceData();
    } catch {
      const msg = "Network error saving order. Your entered details are preserved—please retry.";
      setOrderModalError(msg);
      setNotice({ type: "err", text: msg });
    } finally {
      savingOrderRef.current = false;
      setSavingOrder(false);
    }
  };

  const handleQuickOrderStatus = async (orderId: string, nextStatus: string) => {
    setNotice(null);
    try {
      const res = await fetch("/api/finance/orders", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: orderId,
          order_status: nextStatus,
          completion_date: nextStatus === "Completed" ? getCurrentBusinessDate() : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Status update failed." });
        return;
      }
      setNotice({ type: "ok", text: `Order marked ${nextStatus}.` });
      await loadFinanceData();
    } catch {
      setNotice({ type: "err", text: "Failed to update order status." });
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!payOrderId && payType !== "Advance") || !payAmount) return;
    setNotice(null);
    if (!payIdemKeyRef.current) {
      payIdemKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `pay_${crypto.randomUUID()}`
          : `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }
    const idemKey = payIdemKeyRef.current;
    if (paySubmitting) return;
    setPaySubmitting(true);
    try {
      const res = await fetch("/api/finance/payments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
        },
        body: JSON.stringify({
          idempotency_key: idemKey,
          order_id: payOrderId || undefined,
          amount: Number(payAmount),
          payment_date: payDate,
          payment_mode: payMode,
          payment_type: payType,
          account_id: payAccountId || "acc_bank_main",
          tds_amount: Number(payTds || 0),
          retention_amount: Number(payRetention || 0),
          transaction_ref: payRef.trim() || null,
          notes: payNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status !== 409) payIdemKeyRef.current = null;
        setNotice({ type: "err", text: json.error || "Failed to record payment." });
        return;
      }
      payIdemKeyRef.current = null;
      setNotice({ type: "ok", text: "Customer payment recorded and ledger updated." });
      setPayAmount("");
      setPayTds("0");
      setPayRetention("0");
      setPayRef("");
      setPayNotes("");
      setPayUserEdited(false);
      setRecordPaymentModalOpen(false);
      if (hadDirtyFinanceRef.current) {
        hadDirtyFinanceRef.current = false;
        onFinanceRecoveryChange?.(null);
      }
      await loadFinanceData();
    } catch {
      setNotice({ type: "err", text: "Network error recording payment." });
    } finally {
      setPaySubmitting(false);
    }
  };

  const handleReversePayment = async (paymentId: string, reasonText?: string): Promise<boolean> => {
    setNotice(null);
    try {
      const res = await fetch("/api/finance/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reverse",
          payment_id: paymentId,
          reason: (reasonText || "").trim() || "Authorized payment correction reversal",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotice({ type: "ok", text: "Payment reversed cleanly with balanced voucher and audit trail." });
        await loadFinanceData();
        return true;
      } else {
        setNotice({ type: "err", text: json.error || "Failed to reverse payment." });
        return false;
      }
    } catch {
      setNotice({ type: "err", text: "Network error reversing payment." });
      return false;
    }
  };

  const handleConfirmDeletePayment = async () => {
    if (!deletePaymentTarget || deletePaymentBusy) return;
    setDeletePaymentBusy(true);
    try {
      const ok = await handleReversePayment(deletePaymentTarget.id, deletePaymentReason);
      if (ok) {
        setDeletePaymentTarget(null);
        setDeletePaymentReason("");
      }
    } finally {
      setDeletePaymentBusy(false);
    }
  };

  const handleApproveClaim = async (claimId: string) => {
    setNotice(null);
    try {
      const res = await fetch("/api/expenses", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: claimId, action: "approve" }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Approval failed." });
        return;
      }
      setNotice({ type: "ok", text: "Expense approved and posted." });
      await loadFinanceData();
    } catch {
      setNotice({ type: "err", text: "Failed to approve expense." });
    }
  };

  const handleRejectClaim = async () => {
    if (!rejectModalClaim || !rejectReason.trim()) return;
    setNotice(null);
    try {
      const res = await fetch("/api/expenses", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: rejectModalClaim.id, action: "reject", reason: rejectReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Rejection failed." });
        return;
      }
      setNotice({ type: "ok", text: "Expense rejected and employee notified." });
      setRejectModalClaim(null);
      setRejectReason("");
      await loadFinanceData();
    } catch {
      setNotice({ type: "err", text: "Failed to reject expense." });
    }
  };

  const handleReimburseClaim = async () => {
    if (!reimburseModalClaim) return;
    setNotice(null);
    const amt = Number(reimbAmount || reimburseModalClaim.approved_amount || reimburseModalClaim.amount);
    if (!reimbIdemKeyRef.current) {
      reimbIdemKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `reimb_${crypto.randomUUID()}`
          : `reimb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }
    const idemKey = reimbIdemKeyRef.current;
    try {
      const res = await fetch("/api/expenses/reimbursements", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
        },
        body: JSON.stringify({
          idempotency_key: idemKey,
          claim_id: reimburseModalClaim.id,
          amount: amt,
          account_id: reimbAccountId || "acc_bank_main",
          payment_mode: reimbMode,
          reference_no: reimbRef.trim() || null,
          payment_date: reimbDate,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status !== 409) reimbIdemKeyRef.current = null;
        setNotice({ type: "err", text: json.error || "Reimbursement failed." });
        return;
      }
      reimbIdemKeyRef.current = null;
      setNotice({ type: "ok", text: "Reimbursement recorded and employee notified." });
      setReimburseModalClaim(null);
      setReimbRef("");
      await loadFinanceData();
    } catch {
      setNotice({ type: "err", text: "Failed to process reimbursement." });
    }
  };

  const handleDirectExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingDirectExpRef.current || submittingDirectExp) return;
    setDirectExpError(null);
    setNotice(null);

    if (!directExpTitle.trim()) {
      const msg = "Please enter a Direct Company Expense Purpose.";
      setDirectExpError(msg);
      setNotice({ type: "err", text: msg });
      return;
    }
    const amt = Number(directExpAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      const msg = "Please enter a valid expense amount greater than 0.";
      setDirectExpError(msg);
      setNotice({ type: "err", text: msg });
      return;
    }

    submittingDirectExpRef.current = true;
    setSubmittingDirectExp(true);
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: directExpTitle.trim(),
          paid_to: directExpPaidTo.trim() || "Company Vendor",
          amount: amt,
          category_name: directExpCatName || "Other",
          expense_date: directExpDate || getCurrentBusinessDate(),
          payment_mode: "Bank Transfer",
          paid_by: "Company",
          ownerDirectPost: currentUser?.role === "Admin",
          isCompanyDirect: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.error || "Failed to add expense.";
        setDirectExpError(msg);
        setNotice({ type: "err", text: msg });
        return;
      }
      setNotice({ type: "ok", text: "Company expense recorded." });
      setDirectExpTitle("");
      setDirectExpPaidTo("");
      setDirectExpAmount("");
      await loadFinanceData();
    } catch {
      const msg = "Failed to record company expense.";
      setDirectExpError(msg);
      setNotice({ type: "err", text: msg });
    } finally {
      submittingDirectExpRef.current = false;
      setSubmittingDirectExp(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) return;
    try {
      const res = await fetch("/api/finance/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_account",
          name: newAccName.trim(),
          account_type: newAccType,
          opening_balance: Number(newAccOpening || 0),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotice({ type: "ok", text: "Account created." });
        setNewAccName("");
        setNewAccOpening("0");
        await loadFinanceData();
      } else {
        setNotice({ type: "err", text: json.error || "Failed to create account." });
      }
    } catch {
      setNotice({ type: "err", text: "Network error creating account." });
    }
  };

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txAmount || !txAccountId) return;
    try {
      const res = await fetch("/api/finance/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tx_type: txType,
          account_id: txAccountId,
          amount: Number(txAmount),
          tx_date: txDate,
          description: txDesc.trim() || txType,
          category: txType,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotice({ type: "ok", text: "Ledger transaction recorded." });
        setTxAmount("");
        setTxDesc("");
        await loadFinanceData();
      } else {
        setNotice({ type: "err", text: json.error || "Failed to record ledger transaction." });
      }
    } catch {
      setNotice({ type: "err", text: "Network error recording ledger transaction." });
    }
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;
    try {
      const res = await fetch("/api/employees", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingEmployee.id,
          designation: empDesignation,
          department: empDepartment,
          mobile: empMobile,
          employment_status: empStatus,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotice({ type: "ok", text: `Updated ${editingEmployee.full_name}.` });
        setEditingEmployee(null);
        await loadFinanceData();
      } else {
        setNotice({ type: "err", text: json.error || "Failed to update employee." });
      }
    } catch {
      setNotice({ type: "err", text: "Network error updating employee." });
    }
  };

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    const list = orders.filter((o) => {
      if (orderStatusFilter !== "ALL" && o.order_status !== orderStatusFilter) return false;
      if (paymentStatusFilter !== "ALL" && o.payment_status !== paymentStatusFilter) return false;
      if (q) {
        const hay = `${o.order_no} ${o.client_name} ${o.project_name} ${o.quotation_no || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (orderSort === "date_asc") return String(a.order_date).localeCompare(String(b.order_date));
      if (orderSort === "value_desc") return Number(b.total_order_value || 0) - Number(a.total_order_value || 0);
      if (orderSort === "outstanding_desc") return Number(b.outstanding_amount || 0) - Number(a.outstanding_amount || 0);
      return String(b.order_date).localeCompare(String(a.order_date));
    });
  }, [orders, orderSearch, orderStatusFilter, paymentStatusFilter, orderSort]);

  const totalOrderPages = Math.max(1, Math.ceil(filteredOrders.length / orderPageSize));
  const pagedOrders = filteredOrders.slice((orderPage - 1) * orderPageSize, orderPage * orderPageSize);

  const selectedPayOrder = orders.find((o) => o.id === payOrderId);

  const filteredClaims = useMemo(() => {
    const q = expenseSearch.trim().toLowerCase();
    return claims.filter((c) => {
      if (expenseFilter !== "ALL" && c.status !== expenseFilter) return false;
      if (q) {
        const hay = `${c.claim_no} ${c.description || ""} ${c.paid_to || ""} ${c.category_name || ""} ${c.emp_name || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [claims, expenseFilter, expenseSearch]);

  const pendingReimburseClaims = claims.filter(
    (c) => c.status === "Approved" && c.paid_by === "Self" && c.reimbursement_status !== "Reimbursed"
  );

  const tabs: Array<{ id: FinanceTab; label: string; icon: React.ReactNode }> = [
    ...(canViewFinanceDashboard ? [{ id: "dashboard" as FinanceTab, label: "Dashboard", icon: <TrendingUp className="w-3.5 h-3.5" /> }] : []),
    { id: "orders", label: "Orders", icon: <Briefcase className="w-3.5 h-3.5" /> },
    { id: "payments", label: "Payments", icon: <IndianRupee className="w-3.5 h-3.5" /> },
    { id: "followups", label: "Follow-ups", icon: <AlertCircle className="w-3.5 h-3.5" /> },
    { id: "expenses", label: "Expenses", icon: <Receipt className="w-3.5 h-3.5" /> },
    { id: "reimbursements", label: "Reimbursements", icon: <BadgeIndianRupee className="w-3.5 h-3.5" /> },
    { id: "accounts", label: "Accounts", icon: <Landmark className="w-3.5 h-3.5" /> },
    { id: "accounting", label: "Ledgers & CoA", icon: <FileText className="w-3.5 h-3.5" /> },
    { id: "employees", label: "Employees", icon: <Users className="w-3.5 h-3.5" /> },
    { id: "reports", label: "Reports", icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
  ];

  const k = dash?.kpis || {};
  const monthlySeries = dash?.monthlySeries || [];
  const expenseByCategory = dash?.expenseByCategory || [];
  const maxMonthVal = Math.max(1, ...monthlySeries.map((x: any) => Math.max(Number(x.turnover || 0), Number(x.expenses || 0))));

  return (
    <div className="px-[10px] py-2 sm:px-3.5 sm:py-2.5 md:px-4 md:py-2.5 max-w-7xl mx-auto space-y-2">
      {/* Standardized Compact Page Heading + Global FY Selector */}
      <PageHeader
        title="aFinance"
        description={`Confirmed orders, receivables, project costing & expenses • ${formatFYLabel(selectedFY)}`}
        className={`border-b pb-2 ${borderCol}`}
        actions={
          <>
            <div className={`flex items-center gap-1.5 border rounded-[6px] px-2 h-[32px] text-[12px] ${subCardBg} ${textHeader}`}>
              <Calendar className={`w-3.5 h-3.5 ${textMuted}`} />
              <select
                aria-label="Finance Financial Year"
                value={selectedFY}
                onChange={(e) => {
                  setSelectedFY(e.target.value);
                  setOrderPage(1);
                }}
                className="aven-compact-select bg-transparent text-[12px] focus:outline-none cursor-pointer"
              >
                {availableFYs.map((fy) => (
                  <option key={fy} value={fy} className={isDark ? "bg-[#101010] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"}>
                    {fy === currentFY ? `${formatFYLabel(fy)} (Current)` : formatFYLabel(fy)}
                  </option>
                ))}
                <option value="ALL" className={isDark ? "bg-[#101010] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"}>
                  All Financial Years
                </option>
              </select>
            </div>
            {selectedFY !== currentFY && (
              <button
                onClick={resetToCurrentFY}
                className={`h-[32px] px-2.5 rounded-[6px] border text-[12px] font-medium cursor-pointer ${subCardBg} ${textHeader}`}
              >
                Reset FY
              </button>
            )}
            {canOpenFinanceReports && (
              <button
                type="button"
                data-testid="finance-report-export-btn"
                onClick={() => setReportDialogOpen(true)}
                className={`h-[32px] px-2.5 rounded-[6px] border text-[12px] font-medium flex items-center gap-1.5 cursor-pointer ${subCardBg} ${textHeader}`}
                title="Export & Share Finance Reports"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export &amp; Share</span>
              </button>
            )}
            <button
              onClick={loadFinanceData}
              className={`h-[32px] w-[32px] flex items-center justify-center rounded-[6px] border cursor-pointer ${subCardBg} ${textMuted}`}
              title="Refresh Finance Data"
              aria-label="Refresh Finance Data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <ContextualReportMenu
              reportType={
                activeTab === "payments"
                  ? "customer_payment_register"
                  : activeTab === "followups"
                  ? "outstanding_receivables"
                  : activeTab === "expenses"
                  ? "expense_register"
                  : activeTab === "accounting"
                  ? "day_book"
                  : "sales_register"
              }
              filters={{ fy: selectedFY }}
              isDark={isDark}
              canExport={canExport}
              testId="afinance-report-menu"
              label="Finance report actions"
            />
          </>
        }
      />

      {/* Sub-navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            className={`h-[30px] px-2.5 rounded-[6px] text-[12px] font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer flex items-center gap-1.5 border ${
              activeTab === t.id
                ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                : `bg-transparent border-[#DADADA] dark:border-[#363636] ${textMuted} hover:bg-[#F5F5F5] dark:hover:bg-[#181818] hover:text-[#080808] dark:hover:text-[#FFFFFF]`
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {loadError && (
        <div className="p-3 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-400 text-[13px] flex items-center justify-between">
          <span>{loadError}</span>
          <button onClick={loadFinanceData} className="underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* 1. FINANCIAL DASHBOARD */}
      {activeTab === "dashboard" && canViewFinanceDashboard && (
        <div className="space-y-2.5">
          <MetricGroup>
            <MetricCard
              grouped
              label="Basic Turnover (Excl. GST)"
              value={formatINR(k.basicTurnover || 0)}
              helper={`GST Incl: ${formatINR(k.gstInclusiveValue || 0)} • ${k.convertedOrders || 0} Orders`}
            />
            <MetricCard
              grouped
              label="Customer Received"
              value={formatINR(k.customerReceived || 0)}
              helper={`Outstanding: ${formatINR(k.selectedFYOutstanding || 0)}`}
            />
            <MetricCard
              grouped
              label="Gross Profit"
              value={formatINR(k.grossProfit || 0)}
              helper={`Direct Costs: ${formatINR(k.directProjectCosts || 0)}`}
              tone={(k.grossProfit || 0) < 0 ? "danger" : "default"}
            />
            <MetricCard
              grouped
              label="Net Profit"
              value={formatINR(k.netProfit || 0)}
              helper={`Approved Expenses: ${formatINR(k.operatingExpenses || 0)}`}
              tone={(k.netProfit || 0) < 0 ? "danger" : "success"}
            />
          </MetricGroup>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Monthly Turnover vs Expenses Chart */}
            <div className={`lg:col-span-2 p-5 rounded-lg border ${cardBg} space-y-4`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className={`text-[15px] font-semibold ${textHeader}`}>Monthly Turnover vs Approved Expenses</h3>
                  <p className={`text-[12px] ${textMuted}`}>Indian Financial Year (Apr &ndash; Mar)</p>
                </div>
                <div className="sm:text-right">
                  <span className={`text-[11px] block ${textMuted}`}>Recorded Net Cash Movement (Unreconciled)</span>
                  <span className={`text-[13px] font-semibold tabular-nums ${textHeader}`}>{inr.format(k.cashBalance || 0)}</span>
                </div>
              </div>
              {monthlySeries.length === 0 ? (
                <p className={`text-[13px] py-12 text-center ${textMuted}`}>No monthly activity in {formatFYLabel(selectedFY)}.</p>
              ) : (
                <div className={`h-44 flex items-end justify-between gap-2 border-b ${borderCol} pb-2`}>
                  {monthlySeries.map((m: any) => {
                    const tVal = Number(m.turnover || 0);
                    const eVal = Number(m.expenses || 0);
                    const hTurn = Math.min(100, Math.round((tVal / maxMonthVal) * 100));
                    const hExp = Math.min(100, Math.round((eVal / maxMonthVal) * 100));
                    return (
                      <div key={m.month} className="flex-1 flex flex-col items-center h-full justify-end gap-1">
                        <div className="w-full flex items-end justify-center gap-1 h-full">
                          <div
                            style={{ height: `${tVal > 0 ? Math.max(6, hTurn) : 2}%` }}
                            className={`w-1/2 max-w-[18px] rounded-t-sm ${isDark ? "bg-[#FFFFFF]/85" : "bg-[#080808]/85"}`}
                            title={`${m.month} Turnover: ${inr.format(tVal)}`}
                          />
                          <div
                            style={{ height: `${eVal > 0 ? Math.max(6, hExp) : 2}%` }}
                            className={`w-1/2 max-w-[18px] rounded-t-sm ${isDark ? "bg-[#737373]" : "bg-[#A3A3A3]"}`}
                            title={`${m.month} Expenses: ${inr.format(eVal)}`}
                          />
                        </div>
                        <span className={`text-[11px] tabular-nums ${textMuted}`}>{m.month}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className={`flex items-center gap-4 text-[11px] ${textMuted}`}>
                <span className="flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-xs inline-block ${isDark ? "bg-[#FFFFFF]" : "bg-[#080808]"}`} /> Turnover (Excl. GST)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-xs inline-block ${isDark ? "bg-[#737373]" : "bg-[#A3A3A3]"}`} /> Approved Expenses
                </span>
              </div>
            </div>

            {/* Expense Category Breakdown */}
            <div className={`p-5 rounded-lg border ${cardBg} space-y-3`}>
              <h3 className={`text-[15px] font-semibold ${textHeader}`}>Expense Breakdown</h3>
              {expenseByCategory.length === 0 ? (
                <p className={`text-[13px] py-8 text-center ${textMuted}`}>No approved expenses in {formatFYLabel(selectedFY)}.</p>
              ) : (
                <div className="space-y-2.5">
                  {expenseByCategory.slice(0, 8).map((cat: any) => (
                    <div key={cat.category} className="flex items-center justify-between text-[13px]">
                      <span className={textHeader}>
                        {cat.category} <span className={`text-[11px] ${textMuted}`}>({cat.count})</span>
                      </span>
                      <span className={`font-medium tabular-nums ${textHeader}`}>{inr.format(cat.total)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. ORDERS WORKSPACE */}
      {activeTab === "orders" && (
        <div className="space-y-3">
          <div className={`p-3 rounded-lg border ${cardBg} flex flex-wrap items-center justify-between gap-2`}>
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <div className="relative flex-1 min-w-[160px] max-w-sm">
                <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${textMuted}`} />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => {
                    setOrderSearch(e.target.value);
                    setOrderPage(1);
                  }}
                  placeholder="Search order no, client, project..."
                  className={`w-full h-8 pl-8 pr-3 rounded-[8px] border text-[12.5px] ${inputCls}`}
                />
              </div>

              <CompactFilterPopover
                title="Order Filters"
                isDark={isDark}
                testIdPrefix="finance-orders-filter"
                activeCount={(orderStatusFilter !== "ALL" ? 1 : 0) + (paymentStatusFilter !== "ALL" ? 1 : 0) + (orderSort !== "date_desc" ? 1 : 0)}
                onClear={() => {
                  setOrderStatusFilter("ALL");
                  setPaymentStatusFilter("ALL");
                  setOrderSort("date_desc");
                  setOrderPage(1);
                }}
              >
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${textMuted}`}>Order Status</span>
                  <select
                    value={orderStatusFilter}
                    onChange={(e) => {
                      setOrderStatusFilter(e.target.value);
                      setOrderPage(1);
                    }}
                    className={`w-full h-8 px-2.5 rounded-[8px] border text-[12px] ${inputCls}`}
                  >
                    <option value="ALL">All Order Statuses</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Completed">Completed</option>
                    <option value="Financially Closed">Financially Closed</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${textMuted}`}>Payment Status</span>
                  <select
                    value={paymentStatusFilter}
                    onChange={(e) => {
                      setPaymentStatusFilter(e.target.value);
                      setOrderPage(1);
                    }}
                    className={`w-full h-8 px-2.5 rounded-[8px] border text-[12px] ${inputCls}`}
                  >
                    <option value="ALL">All Payment Statuses</option>
                    <option value="Pending Payment">Pending Payment</option>
                    <option value="Partially Paid">Partially Paid</option>
                    <option value="Fully Paid">Fully Paid</option>
                    <option value="Financially Closed">Financially Closed</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${textMuted}`}>Sort By</span>
                  <select
                    value={orderSort}
                    onChange={(e) => setOrderSort(e.target.value as any)}
                    className={`w-full h-8 px-2.5 rounded-[8px] border text-[12px] ${inputCls}`}
                  >
                    <option value="date_desc">Newest First</option>
                    <option value="date_asc">Oldest First</option>
                    <option value="value_desc">Highest Value</option>
                    <option value="outstanding_desc">Highest Outstanding</option>
                  </select>
                </label>
              </CompactFilterPopover>
            </div>

            <div className="flex items-center gap-2">
              {orders.some((o: any) => o.reconciliation_flag) && (
                <button
                  type="button"
                  data-testid="finance-reconciliation-view-issues-btn"
                  onClick={() => setReconModalOpen(true)}
                  className="h-8 px-2.5 rounded-[8px] border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Reconcile ({orders.filter((o: any) => o.reconciliation_flag).length})</span>
                </button>
              )}

              <button
                onClick={() => openNewOrderModal("quotation")}
                className="h-8 px-3 rounded-[8px] border border-[#080808] dark:border-white bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Order</span>
              </button>
            </div>
          </div>

          <div className={`rounded-lg border ${cardBg} overflow-x-auto`}>
            <table className="w-full text-[13px] text-left">
              <thead className={`border-b ${borderCol} ${subCardBg} ${textMuted} text-[12px] font-medium sticky top-0`}>
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">Order No</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Order Date</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Client</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Project</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Basic Value</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Value</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Received</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Outstanding</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Gross Profit</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Order Status</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Payment Status</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${borderCol}`}>
                {pagedOrders.map((o) => (
                  <tr key={o.id} className={isDark ? "hover:bg-[#1D1F23]" : "hover:bg-[#F7F8FA]"}>
                    <td className="py-2.5 px-3 font-mono text-[12px] font-medium whitespace-nowrap" title={o.legacy_ref ? `Legacy: ${o.legacy_ref}` : o.order_no}>
                      {o.order_no}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">{String(o.order_date || "").slice(0, 10)}</td>
                    <td className="py-2.5 px-3 font-medium max-w-[180px] truncate" title={o.client_name}>{o.client_name}</td>
                    <td className="py-2.5 px-3 max-w-[200px] truncate" title={o.project_name}>{o.project_name}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{inr.format(o.basic_value || 0)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{inr.format(o.total_order_value || 0)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-emerald-500">{inr.format(o.received_amount || 0)}</td>
                    <td className={`py-2.5 px-3 text-right tabular-nums whitespace-nowrap ${Number(o.outstanding_amount || 0) > 0 ? "text-rose-500 font-medium" : ""}`}>
                      {inr.format(o.outstanding_amount || 0)}
                    </td>
                    <td className={`py-2.5 px-3 text-right tabular-nums whitespace-nowrap ${Number(o.gross_profit || 0) < 0 ? "text-rose-500" : ""}`}>
                      {inr.format(o.gross_profit || 0)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-[12px]">{o.order_status}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-[12px]">{o.payment_status}</td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => setWorkspaceOrderId(o.id)}
                          data-testid={`open-order-workspace-${o.order_no}`}
                          className="h-7 px-2.5 rounded-[7px] text-[11.5px] font-medium cursor-pointer bg-[#080808] dark:bg-white text-white dark:text-[#080808]"
                          title="Open Connected Order Workspace (Billing, Payments, Challans, Purchases)"
                        >
                          Open
                        </button>
                        <ActionOverflowMenu
                          testId={`order-row-overflow-${o.order_no}`}
                          isDark={isDark}
                          label={`Actions for order ${o.order_no}`}
                          items={[
                            {
                              id: "edit",
                              label: "Edit Order & Costing",
                              icon: Edit3,
                              onClick: () => openEditOrderModal(o),
                            },
                            {
                              id: "pay",
                              label: "Record Customer Payment",
                              icon: IndianRupee,
                              hidden: Number(o.outstanding_amount || 0) <= 0,
                              onClick: () => {
                                setActiveTab("payments");
                                openRecordPaymentModal(o.id, Number(o.outstanding_amount || 0));
                              },
                            },
                            {
                              id: "wa",
                              label: "Send WhatsApp Payment Reminder",
                              icon: WhatsAppIcon,
                              hidden: Number(o.outstanding_amount || 0) <= 0,
                              onClick: () => setWaReminderOrder(o),
                            },
                            {
                              id: "complete",
                              label: "Mark Order Completed",
                              icon: CheckCircle2,
                              dividerBefore: true,
                              hidden: o.order_status === "Completed" || o.order_status === "Financially Closed",
                              onClick: () => handleQuickOrderStatus(o.id, "Completed"),
                            },
                            {
                              id: "close",
                              label: "Financially Close Order",
                              icon: CheckCircle2,
                              hidden: !(o.order_status === "Completed" && Number(o.outstanding_amount || 0) <= 0.01),
                              onClick: () => handleQuickOrderStatus(o.id, "Financially Closed"),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
                {pagedOrders.length === 0 && (
                  <tr>
                    <td colSpan={12} className={`py-8 text-center ${textMuted}`}>
                      No confirmed orders match the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {filteredOrders.length > 0 && (
              <DataPaginationBar
                page={orderPage}
                totalPages={totalOrderPages}
                totalItems={filteredOrders.length}
                limit={orderPageSize}
                onPageChange={(nextPg) => setOrderPage(nextPg)}
                onLimitChange={(nextLim) => {
                  setOrderPageSize(nextLim);
                  setOrderPage(1);
                }}
                isDark={isDark}
                itemLabel="orders"
                testIdPrefix="finance-orders-pagination"
              />
            )}
          </div>
        </div>
      )}

      {/* 3. CUSTOMER PAYMENTS */}
      {activeTab === "payments" && (
        <div className="space-y-2.5">
          {/* Compact Header Row — on-demand Record Payment button */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className={`text-[13px] font-semibold ${textHeader}`}>
              Order-Wise Customer Collections ({orders.length})
            </h4>
            <div className="flex items-center gap-1.5">
              {FINANCE_ENHANCEMENTS_ENABLED && (
                <button
                  type="button"
                  data-testid="open-finance-insights-btn"
                  onClick={() => setInsightsHubState({ open: true, tab: "ageing" })}
                  className={`inline-flex items-center gap-1 h-9 sm:h-8 px-2.5 rounded-md border text-[12px] font-medium whitespace-nowrap cursor-pointer ${subCardBg}`}
                >
                  <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                  <span>Insights</span>
                </button>
              )}
              <button
                type="button"
                data-testid="open-record-payment-btn"
                onClick={() => openRecordPaymentModal()}
                className="inline-flex items-center gap-1.5 h-9 sm:h-8 px-3 rounded-md border border-[#080808] dark:border-white bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[12px] font-medium whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Record Payment</span>
              </button>
            </div>
          </div>

          {/* Order-Wise Grouped Customer Payments */}
          <div className="space-y-2" data-testid="grouped-customer-payments">
            {orders.map((ord) => {
              const ordPays = operationalPayments.filter((p) => p.order_id === ord.id);
              const validTxCount = ordPays.filter(
                (p) => p.status === "Posted" && !p.reversal_of_id && p.payment_type !== "Reversal"
              ).length;
              const hasStoredBasic = ord.basic_value !== null && ord.basic_value !== undefined && ord.basic_value !== "";
              const hasStoredGst = ord.gst_amount !== null && ord.gst_amount !== undefined && ord.gst_amount !== "";
              const basicVal = hasStoredBasic ? Number(ord.basic_value) : null;
              const gstVal = hasStoredGst ? Number(ord.gst_amount) : null;
              const totalOrd = Number(ord.total_order_value || 0);
              const invAmt = Number(ord.invoiced_amount || ord.tax_invoice_amount || 0);
              const recv = Number(ord.received_amount || 0);
              const out = Math.max(0, totalOrd - recv);
              const pct = totalOrd > 0 ? Math.min(100, Math.round((recv / totalOrd) * 100)) : 0;
              const isOpen = Boolean(expandedPayOrders[ord.id]);
              return (
                <div key={ord.id} className={`rounded-lg border ${cardBg} overflow-hidden`}>
                  <div className="p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedPayOrders((prev) => ({ ...prev, [ord.id]: !prev[ord.id] }))}
                        className="flex items-center gap-2 text-left flex-1 min-w-[200px] cursor-pointer"
                      >
                        {isOpen ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
                        <div className="min-w-0">
                          <div className="font-semibold text-[13px] flex flex-wrap items-center gap-1.5">
                            <span className="font-mono">{ord.order_no}</span>
                            <span>{ord.client_name}</span>
                            <span className="px-1.5 py-0.5 rounded-full border border-current/20 text-[10px] font-medium">
                              {ord.payment_status || "Unpaid"}
                            </span>
                          </div>
                          <div className={`text-[11px] ${textMuted} truncate`}>
                            {ord.project_name || "Project / Job"} · {validTxCount} valid tx · {pct}% paid
                            {ord.next_followup_date ? ` · Follow-up: ${String(ord.next_followup_date).slice(0, 10)}` : ""}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {out > 0.01 && (
                          <button
                            type="button"
                            onClick={() => openRecordPaymentModal(ord.id, out)}
                            className="h-8 sm:h-7 px-2.5 rounded border border-[#080808] dark:border-white bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[11px] font-medium whitespace-nowrap cursor-pointer"
                          >
                            Record Payment
                          </button>
                        )}
                        <ActionOverflowMenu
                          isDark={isDark}
                          label={`Actions for ${ord.order_no}`}
                          testId={`pay-order-menu-${ord.id}`}
                          items={[
                            {
                              id: "open_order",
                              label: "Open Order Workspace",
                              icon: Briefcase,
                              onClick: () => setWorkspaceOrderId(ord.id),
                            },
                            {
                              id: "record_adv",
                              label: "Record Payment / Advance",
                              icon: Plus,
                              onClick: () => openRecordPaymentModal(ord.id, out > 0 ? out : undefined),
                            },
                            ...(FINANCE_ENHANCEMENTS_ENABLED
                              ? [
                                  {
                                    id: "customer_360",
                                    label: "Customer 360",
                                    icon: Users,
                                    onClick: () => setDrawer360({ open: true, mode: "customer", entityKey: String(ord.client_name || "") }),
                                  },
                                  {
                                    id: "order_timeline",
                                    label: "Order Timeline",
                                    icon: Calendar,
                                    onClick: () => setDrawer360({ open: true, mode: "timeline", entityKey: String(ord.id) }),
                                  },
                                  {
                                    id: "milestones",
                                    label: "Payment Milestones",
                                    icon: Receipt,
                                    onClick: () => setInsightsHubState({ open: true, tab: "milestones", orderTotal: totalOrd, received: recv }),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </div>
                    </div>

                    {/* Compact labeled financial strip inside the order row (no separate KPI cards) */}
                    <div className={`grid grid-cols-3 sm:grid-cols-6 gap-x-3 gap-y-1.5 pt-2 border-t ${borderCol} tabular-nums text-[11px]`}>
                      <div>
                        <div className={`text-[10px] ${textMuted}`}>Basic (Excl. GST)</div>
                        <div className="font-medium truncate">{basicVal !== null ? inr.format(basicVal) : "—"}</div>
                      </div>
                      <div>
                        <div className={`text-[10px] ${textMuted}`}>GST</div>
                        <div className="font-medium truncate">{gstVal !== null ? inr.format(gstVal) : "—"}</div>
                      </div>
                      <div>
                        <div className={`text-[10px] ${textMuted}`}>Order Total</div>
                        <div className="font-semibold truncate">{inr.format(totalOrd)}</div>
                      </div>
                      <div>
                        <div className={`text-[10px] ${textMuted}`}>Invoiced</div>
                        <div className="font-medium truncate">{inr.format(invAmt)}</div>
                      </div>
                      <div>
                        <div className={`text-[10px] ${textMuted}`}>Received ({pct}%)</div>
                        <div className="font-semibold text-emerald-600 dark:text-emerald-400 truncate">{inr.format(recv)}</div>
                      </div>
                      <div>
                        <div className={`text-[10px] ${textMuted}`}>Outstanding</div>
                        <div className={`font-semibold truncate ${out > 0.01 ? "text-rose-600 dark:text-rose-400" : ""}`}>
                          {inr.format(out)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {isOpen && (
                    <div className={`border-t ${borderCol} p-2.5 ${subCardBg}`}>
                      {ordPays.length === 0 ? (
                        <div className={`text-[11.5px] ${textMuted}`}>No active payment entries for this order.</div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-[12px] text-left">
                            <thead>
                              <tr className={`border-b ${borderCol} ${textMuted} text-[11px]`}>
                                <th className="py-1.5 pr-3">Date</th>
                                <th className="py-1.5 pr-3">Type</th>
                                <th className="py-1.5 pr-3">Mode</th>
                                <th className="py-1.5 pr-3">Account</th>
                                <th className="py-1.5 pr-3">Reference / UTR</th>
                                <th className="py-1.5 pr-3">Status</th>
                                <th className="py-1.5 pr-2 text-right">Amount</th>
                                <th className="py-1.5 text-right w-10"></th>
                              </tr>
                            </thead>
                            <tbody className={`divide-y ${borderCol}`}>
                              {ordPays.map((p) => {
                                const canDeleteTx =
                                  isAdminUser &&
                                  p.status === "Posted" &&
                                  Number(p.amount) > 0 &&
                                  !p.reversal_of_id &&
                                  p.payment_type !== "Reversal";
                                return (
                                  <tr key={p.id}>
                                    <td className="py-1.5 pr-3 tabular-nums whitespace-nowrap">
                                      {p.payment_date ? String(p.payment_date).slice(0, 10) : "-"}
                                    </td>
                                    <td className="py-1.5 pr-3 whitespace-nowrap">{p.payment_type || "-"}</td>
                                    <td className="py-1.5 pr-3 whitespace-nowrap">{p.payment_mode}</td>
                                    <td className="py-1.5 pr-3 whitespace-nowrap">{p.account_name || "-"}</td>
                                    <td className="py-1.5 pr-3 font-mono text-[11px] whitespace-nowrap">{p.transaction_ref || "-"}</td>
                                    <td className="py-1.5 pr-3 whitespace-nowrap">{p.status}</td>
                                    <td className={`py-1.5 pr-2 text-right tabular-nums font-medium whitespace-nowrap ${Number(p.amount) < 0 ? "text-rose-500" : ""}`}>
                                      {inr.format(p.amount)}
                                    </td>
                                    <td className="py-1.5 text-right">
                                      {(canDeleteTx || FINANCE_ENHANCEMENTS_ENABLED) && (
                                        <ActionOverflowMenu
                                          isDark={isDark}
                                          label={`Actions for payment ${p.transaction_ref || p.id}`}
                                          testId={`pay-tx-menu-${p.id}`}
                                          items={[
                                            ...(FINANCE_ENHANCEMENTS_ENABLED
                                              ? [
                                                  {
                                                    id: "view_receipt",
                                                    label: "Payment Receipt (PDF)",
                                                    icon: FileText,
                                                    onClick: () => setReceiptPreviewPaymentId(String(p.id)),
                                                  },
                                                ]
                                              : []),
                                            ...(canDeleteTx
                                              ? [
                                                  {
                                                    id: "delete_payment",
                                                    label: "Delete",
                                                    icon: Trash2,
                                                    destructive: true,
                                                    onClick: () => {
                                                      setDeletePaymentTarget(p);
                                                      setDeletePaymentReason("");
                                                    },
                                                  },
                                                ]
                                              : []),
                                          ]}
                                        />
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
                  )}
                </div>
              );
            })}
          </div>

          {/* Flat operational payment register (neutralized zero-net reversal pairs hidden) */}
          <div className={`rounded-lg border ${cardBg} overflow-x-auto`}>
            <table className="w-full text-[12px] text-left">
              <thead className={`border-b ${borderCol} ${subCardBg} ${textMuted} text-[11px] font-medium`}>
                <tr>
                  <th className="py-2 px-2.5">Date</th>
                  <th className="py-2 px-2.5">Order No</th>
                  <th className="py-2 px-2.5">Client</th>
                  <th className="py-2 px-2.5">Type</th>
                  <th className="py-2 px-2.5">Mode</th>
                  <th className="py-2 px-2.5">Reference</th>
                  <th className="py-2 px-2.5">Status</th>
                  <th className="py-2 px-2.5 text-right">Amount</th>
                  <th className="py-2 px-2 text-right w-10"></th>
                </tr>
              </thead>
              <tbody className={`divide-y ${borderCol}`}>
                {operationalPayments.map((p) => {
                  const canDeleteTx =
                    isAdminUser &&
                    p.status === "Posted" &&
                    Number(p.amount) > 0 &&
                    !p.reversal_of_id &&
                    p.payment_type !== "Reversal";
                  return (
                    <tr key={p.id}>
                      <td className="py-2 px-2.5 whitespace-nowrap tabular-nums">
                        {p.payment_date ? String(p.payment_date).slice(0, 10) : <span className={`${textMuted} text-[11px]`}>Date Missing</span>}
                      </td>
                      <td className="py-2 px-2.5 font-mono text-[11px] whitespace-nowrap">{p.order_no || "On-Account"}</td>
                      <td className="py-2 px-2.5">{p.client_name}</td>
                      <td className="py-2 px-2.5 text-[11px] whitespace-nowrap">{p.payment_type}</td>
                      <td className="py-2 px-2.5 text-[11px] whitespace-nowrap">{p.payment_mode}</td>
                      <td className="py-2 px-2.5 font-mono text-[11px] whitespace-nowrap">{p.transaction_ref || "-"}</td>
                      <td className="py-2 px-2.5 text-[11px] whitespace-nowrap">{p.status}</td>
                      <td className={`py-2 px-2.5 text-right tabular-nums font-medium whitespace-nowrap ${Number(p.amount) < 0 ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"}`}>
                        {inr.format(p.amount)}
                      </td>
                      <td className="py-2 px-2 text-right">
                        {(canDeleteTx || FINANCE_ENHANCEMENTS_ENABLED) && (
                          <ActionOverflowMenu
                            isDark={isDark}
                            label={`Actions for payment ${p.transaction_ref || p.id}`}
                            testId={`pay-flat-menu-${p.id}`}
                            items={[
                              ...(FINANCE_ENHANCEMENTS_ENABLED
                                ? [
                                    {
                                      id: "view_receipt",
                                      label: "Payment Receipt (PDF)",
                                      icon: FileText,
                                      onClick: () => setReceiptPreviewPaymentId(String(p.id)),
                                    },
                                  ]
                                : []),
                              ...(canDeleteTx
                                ? [
                                    {
                                      id: "delete_payment",
                                      label: "Delete",
                                      icon: Trash2,
                                      destructive: true,
                                      onClick: () => {
                                        setDeletePaymentTarget(p);
                                        setDeletePaymentReason("");
                                      },
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
                {operationalPayments.length === 0 && (
                  <tr>
                    <td colSpan={9} className={`py-6 text-center ${textMuted}`}>
                      No active customer payments recorded in {formatFYLabel(selectedFY)}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* ON-DEMAND COMPACT TITANIUM RECORD PAYMENT DIALOG / MOBILE BOTTOM SHEET */}
          {recordPaymentModalOpen && (
            <div
              className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
              onClick={(e) => {
                if (e.target === e.currentTarget && !paySubmitting) closeRecordPaymentModal();
              }}
            >
              <form
                onSubmit={handleRecordPayment}
                data-testid="record-payment-modal"
                className={`w-full sm:max-w-[650px] max-h-[92dvh] overflow-y-auto rounded-t-xl sm:rounded-lg border p-3.5 sm:p-4 space-y-3 ${cardBg}`}
              >
                <div className={`flex items-center justify-between border-b pb-2 ${borderCol}`}>
                  <div>
                    <h3 className={`text-[14px] font-semibold ${textHeader}`}>Record Customer Payment</h3>
                    {selectedPayOrder && (
                      <div className={`text-[11px] tabular-nums mt-0.5 ${textMuted}`}>
                        {selectedPayOrder.client_name} · Total {inr.format(selectedPayOrder.total_order_value)} · Received{" "}
                        {inr.format(selectedPayOrder.received_amount)} ·{" "}
                        <span className="text-rose-500 font-medium">
                          Out {inr.format(selectedPayOrder.outstanding_amount)}
                        </span>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={closeRecordPaymentModal}
                    className={`p-1 cursor-pointer ${textMuted}`}
                    aria-label="Close Record Payment"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>
                      Order {payType === "Advance" ? "(Optional for On-Account Advance)" : "*"}
                    </label>
                    <select value={payOrderId} onChange={(e) => setPayOrderId(e.target.value)} className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}>
                      <option value="">{payType === "Advance" ? "Unallocated Customer Advance..." : "Select order..."}</option>
                      {orders.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.order_no} — {o.client_name} (Bal: {inr.format(o.outstanding_amount || 0)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Receipt Type</label>
                    <select value={payType} onChange={(e) => setPayType(e.target.value)} className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}>
                      <option value="Advance">Advance</option>
                      <option value="Milestone">Milestone</option>
                      <option value="Balance Receipt">Balance Receipt</option>
                      <option value="Partial">Partial</option>
                      <option value="Full">Full Settlement</option>
                    </select>
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Payment Date *</label>
                    <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Amount (₹) *</label>
                    <input type="number" step="0.01" value={payAmount} onChange={(e) => { setPayUserEdited(true); setPayAmount(e.target.value); }} placeholder="0.00" className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] tabular-nums ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Payment Mode</label>
                    <select value={payMode} onChange={(e) => setPayMode(e.target.value)} className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}>
                      <option value="NEFT">NEFT</option>
                      <option value="RTGS">RTGS</option>
                      <option value="IMPS">IMPS</option>
                      <option value="UPI">UPI</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Cash">Cash</option>
                    </select>
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Bank / Cash Account</label>
                    <select value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)} className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>UTR / Cheque Ref</label>
                    <input type="text" value={payRef} onChange={(e) => { setPayUserEdited(true); setPayRef(e.target.value); }} placeholder="UTR / Ref" className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>TDS Deducted (₹)</label>
                    <input type="number" step="0.01" min="0" value={payTds} onChange={(e) => setPayTds(e.target.value)} placeholder="0.00" className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] tabular-nums ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Retention (₹)</label>
                    <input type="number" step="0.01" min="0" value={payRetention} onChange={(e) => setPayRetention(e.target.value)} placeholder="0.00" className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] tabular-nums ${inputCls}`} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Notes / Narration</label>
                    <input type="text" value={payNotes} onChange={(e) => { setPayUserEdited(true); setPayNotes(e.target.value); }} placeholder="Optional payment narration" className={`w-full h-9 sm:h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`} />
                  </div>
                </div>

                {FINANCE_ENHANCEMENTS_ENABLED && payOrderId && (
                  <SmartAllocationPreviewPanel orderId={payOrderId} amount={payAmount} isDark={isDark} />
                )}

                <div className={`flex items-center justify-end gap-2 pt-2 border-t ${borderCol}`}>
                  <button
                    type="button"
                    disabled={paySubmitting}
                    onClick={closeRecordPaymentModal}
                    className={`h-9 sm:h-8 px-3 rounded-md border text-[12px] font-medium cursor-pointer ${subCardBg}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={paySubmitting}
                    className="h-9 sm:h-8 px-4 rounded-md border border-[#080808] dark:border-white bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[12px] font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {paySubmitting ? "Saving..." : "Save Payment"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* SINGLE ADMIN DELETE (AUTHORIZED REVERSAL) CONFIRMATION DIALOG */}
          {deletePaymentTarget && (
            <div
              className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
              onClick={(e) => {
                if (e.target === e.currentTarget && !deletePaymentBusy) setDeletePaymentTarget(null);
              }}
            >
              <div
                data-testid="confirm-delete-payment-modal"
                className={`w-full max-w-[440px] rounded-lg border p-4 space-y-3 ${cardBg}`}
              >
                <div className={`flex items-center justify-between border-b pb-2 ${borderCol}`}>
                  <h3 className={`text-[14px] font-semibold ${textHeader}`}>Confirm Payment Deletion</h3>
                  <button
                    type="button"
                    disabled={deletePaymentBusy}
                    onClick={() => setDeletePaymentTarget(null)}
                    className={`p-1 cursor-pointer ${textMuted}`}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="space-y-1.5 text-[12px]">
                  <div className="flex justify-between gap-2">
                    <span className={textMuted}>Customer:</span>
                    <span className="font-medium text-right">{deletePaymentTarget.client_name || "-"}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className={textMuted}>Order Ref:</span>
                    <span className="font-mono">{deletePaymentTarget.order_no || "On-Account"}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className={textMuted}>Date:</span>
                    <span className="tabular-nums">{deletePaymentTarget.payment_date ? String(deletePaymentTarget.payment_date).slice(0, 10) : "-"}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className={textMuted}>Amount:</span>
                    <span className="font-semibold tabular-nums text-rose-500">{inr.format(deletePaymentTarget.amount)}</span>
                  </div>
                </div>
                <div>
                  <label className={`block text-[11px] font-medium mb-1 ${textMuted}`}>Correction Reason</label>
                  <input
                    type="text"
                    value={deletePaymentReason}
                    onChange={(e) => setDeletePaymentReason(e.target.value)}
                    placeholder="e.g., Duplicate / wrong amount entry"
                    className={`w-full h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}
                  />
                </div>
                <p className={`text-[11px] leading-snug ${textMuted}`}>
                  Posts an authorized balanced reversal entry and preserves full audit trails, vouchers, and accounting history.
                </p>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={deletePaymentBusy}
                    onClick={() => setDeletePaymentTarget(null)}
                    className={`h-8 px-3 rounded-md border text-[12px] cursor-pointer ${subCardBg}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deletePaymentBusy}
                    onClick={handleConfirmDeletePayment}
                    className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {deletePaymentBusy ? "Reversing..." : "Confirm Delete"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3B. PAYMENT FOLLOW-UPS */}
      {activeTab === "followups" && (
        <PaymentFollowupsPanel
          theme={theme}
          orders={orders}
          onRecordPayment={(ordId) => {
            const ord = orders.find((o) => o.id === ordId);
            setActiveTab("payments");
            openRecordPaymentModal(ordId, ord ? Number(ord.outstanding_amount || 0) : undefined);
          }}
          onOpenOrder={(ordId) => setWorkspaceOrderId(ordId)}
          onOpenWhatsApp={(ord) => setWaReminderOrder(ord)}
        />
      )}

      {/* 4. EXPENSE MANAGEMENT & APPROVALS */}
      {activeTab === "expenses" && (
        <div className="space-y-4">
          <form onSubmit={handleDirectExpense} className={`p-4 rounded-lg border ${cardBg} grid grid-cols-1 sm:grid-cols-7 gap-2.5 items-end`}>
            <div className="sm:col-span-2">
              <label className={`block text-[12px] font-medium mb-1 ${textMuted}`}>Direct Company Expense Purpose *</label>
              <input type="text" value={directExpTitle} onChange={(e) => setDirectExpTitle(e.target.value)} placeholder="e.g. Workshop Electricity" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
            </div>
            <div>
              <label className={`block text-[12px] font-medium mb-1 ${textMuted}`}>Paid To</label>
              <input type="text" value={directExpPaidTo} onChange={(e) => setDirectExpPaidTo(e.target.value)} placeholder="Vendor / Payee" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
            </div>
            <div>
              <label className={`block text-[12px] font-medium mb-1 ${textMuted}`}>Date *</label>
              <input type="date" value={directExpDate} onChange={(e) => setDirectExpDate(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
            </div>
            <div>
              <label className={`block text-[12px] font-medium mb-1 ${textMuted}`}>Category</label>
              <select value={directExpCatName} onChange={(e) => setDirectExpCatName(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}>
                {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className={`block text-[12px] font-medium mb-1 ${textMuted}`}>Amount (₹) *</label>
              <input type="number" step="0.01" value={directExpAmount} onChange={(e) => setDirectExpAmount(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] tabular-nums ${inputCls}`} />
            </div>
            <button
              type="submit"
              disabled={submittingDirectExp}
              className="h-9 px-3.5 rounded-md border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] disabled:opacity-60 text-[#FFFFFF] dark:text-[#080808] text-[13px] font-medium cursor-pointer flex items-center justify-center gap-1"
            >
              <Plus className="w-4 h-4" />
              <span>{submittingDirectExp ? "Saving..." : "Add Expense"}</span>
            </button>
            {directExpError && (
              <div className="sm:col-span-6 text-[12px] text-rose-500 font-medium">
                {directExpError}
              </div>
            )}
          </form>

          <div className={`p-4 rounded-lg border ${cardBg} space-y-3`}>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className={`text-[15px] font-semibold ${textHeader}`}>Expense Register ({filteredClaims.length})</h3>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="text"
                  value={expenseSearch}
                  onChange={(e) => setExpenseSearch(e.target.value)}
                  placeholder="Search claim, payee, category..."
                  className={`h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}
                />
                <select value={expenseFilter} onChange={(e) => setExpenseFilter(e.target.value)} className={`h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}>
                  <option value="ALL">All Statuses</option>
                  <option value="Submitted">Pending Approval (Submitted)</option>
                  <option value="Approved">Approved</option>
                  <option value="Rejected">Rejected</option>
                  <option value="Draft">Draft</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[13px] text-left">
                <thead className={`border-b ${borderCol} ${subCardBg} ${textMuted} text-[12px] font-medium`}>
                  <tr>
                    <th className="py-2 px-3">Claim No</th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Employee / Source</th>
                    <th className="py-2 px-3">Category</th>
                    <th className="py-2 px-3">Paid To &amp; Purpose</th>
                    <th className="py-2 px-3">Paid By</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${borderCol}`}>
                  {filteredClaims.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 px-3 font-mono text-[12px] whitespace-nowrap">{c.claim_no}</td>
                      <td className="py-2 px-3 whitespace-nowrap tabular-nums">{String(c.expense_date || "").slice(0, 10)}</td>
                      <td className="py-2 px-3 whitespace-nowrap">{c.emp_name || (c.is_historical ? "Historical" : "Company")}</td>
                      <td className="py-2 px-3 whitespace-nowrap">{c.category_name}</td>
                      <td className="py-2 px-3 max-w-[260px] truncate" title={`${c.paid_to} — ${c.description}`}>
                        {c.paid_to} &bull; {c.description}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap text-[12px]">{c.paid_by}</td>
                      <td className="py-2 px-3 whitespace-nowrap text-[12px]">
                        {c.status}
                        {c.zero_amount_flag && <span className={`ml-1 text-[10px] ${textMuted}`}>(Zero Flag)</span>}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">{inr.format(c.amount)}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {c.receipt_url && (
                            <button onClick={() => setPreviewReceipt(c.receipt_url)} className="text-[11px] px-2 py-1 border rounded cursor-pointer">
                              Receipt
                            </button>
                          )}
                          {canApprove && c.status === "Submitted" && (
                            <>
                              <button onClick={() => handleApproveClaim(c.id)} className="text-[11px] px-2 py-1 rounded border border-emerald-500/40 text-emerald-500 cursor-pointer">
                                Approve
                              </button>
                              <button onClick={() => setRejectModalClaim(c)} className="text-[11px] px-2 py-1 rounded border border-rose-500/40 text-rose-500 cursor-pointer">
                                Reject
                              </button>
                            </>
                          )}
                          {canReimburse && c.status === "Approved" && c.paid_by === "Self" && c.reimbursement_status !== "Reimbursed" && (
                            <button
                              onClick={() => {
                                setReimburseModalClaim(c);
                                setReimbAmount(String(Number(c.approved_amount ?? c.amount) - Number(c.reimbursed_amount || 0)));
                              }}
                              className="text-[11px] px-2 py-1 rounded border border-[#D4D4D8] dark:border-[#38383D] text-[#52525B] dark:text-[#A1A1AA] cursor-pointer"
                            >
                              Reimburse
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 5. REIMBURSEMENTS & ADVANCES */}
      {activeTab === "reimbursements" && (
        <div className="space-y-4">
          <div className={`p-4 rounded-lg border ${cardBg} space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={`text-[15px] font-semibold ${textHeader}`}>
                Pending Employee Reimbursements ({pendingReimburseClaims.length})
              </h3>
              {canReimburse && Object.values(selectedBatchIds).some(Boolean) && (
                <button
                  type="button"
                  onClick={async () => {
                    const selectedClaims = pendingReimburseClaims.filter((c) => selectedBatchIds[c.id]);
                    if (selectedClaims.length === 0) return;
                    const allocations = selectedClaims.map((c) => ({
                      claim_id: c.id,
                      amount: Math.max(0, Number(c.approved_amount ?? c.amount) - Number(c.reimbursed_amount || 0)),
                    }));
                    const res = await fetch("/api/expenses/reimbursements", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        allocations,
                        account_id: reimbAccountId || accounts[0]?.id || "acc_bank_main",
                        payment_mode: reimbMode || "Bank Transfer",
                        payment_date: reimbDate || getCurrentBusinessDate(),
                        reference_no: reimbRef.trim() || `BATCH-${Date.now()}`,
                      }),
                    });
                    const j = await res.json().catch(() => ({}));
                    if (res.ok) {
                      setNotice({ type: "ok", text: `Batch Voucher ${j.voucher_no || ""} disbursed (${selectedClaims.length} claims).` });
                      setSelectedBatchIds({});
                      await loadFinanceData();
                    } else {
                      setNotice({ type: "err", text: j.error || "Batch reimbursement failed." });
                    }
                  }}
                  className="h-8 px-3 rounded-md bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[12px] font-medium cursor-pointer"
                >
                  Pay Selected Batch ({Object.values(selectedBatchIds).filter(Boolean).length})
                </button>
              )}
            </div>
            {pendingReimburseClaims.length === 0 ? (
              <p className={`text-[13px] ${textMuted}`}>No approved self-paid claims pending reimbursement.</p>
            ) : (
              <div className="space-y-2">
                {pendingReimburseClaims.map((c) => {
                  const remaining = Math.max(0, Number(c.approved_amount ?? c.amount) - Number(c.reimbursed_amount || 0));
                  return (
                    <div key={c.id} className={`p-3 rounded-md border ${subCardBg} flex items-center justify-between gap-3`}>
                      <div className="flex items-center gap-2.5">
                        {canReimburse && (
                          <input
                            type="checkbox"
                            checked={Boolean(selectedBatchIds[c.id])}
                            onChange={(e) => setSelectedBatchIds((prev) => ({ ...prev, [c.id]: e.target.checked }))}
                          />
                        )}
                        <div>
                          <p className={`text-[13px] font-medium ${textHeader}`}>
                            {c.claim_no} &bull; {c.emp_name || "Employee"} &mdash; {c.description}
                          </p>
                          <p className={`text-[12px] ${textMuted}`}>{String(c.expense_date || "").slice(0, 10)} &bull; {c.category_name}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="tabular-nums font-semibold">{inr.format(remaining)}</span>
                        {canReimburse && (
                          <button
                            onClick={() => {
                              setReimburseModalClaim(c);
                              setReimbAmount(String(remaining));
                            }}
                            className="h-8 px-3 rounded-md bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[12px] font-medium cursor-pointer"
                          >
                            Pay Now
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className={`p-4 rounded-lg border ${cardBg} overflow-x-auto`}>
            <h3 className={`text-[15px] font-semibold mb-3 ${textHeader}`}>Reimbursement History &amp; Vouchers</h3>
            <table className="w-full text-[13px] text-left">
              <thead className={`border-b ${borderCol} ${textMuted} text-[12px] font-medium`}>
                <tr>
                  <th className="py-2 pr-3">Voucher No</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Claim</th>
                  <th className="py-2 pr-3">Employee</th>
                  <th className="py-2 pr-3">Mode / Ref</th>
                  <th className="py-2 text-right">Amount</th>
                  <th className="py-2 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${borderCol}`}>
                {reimbursements.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-3 font-mono text-[12px]">{r.voucher_no || `RV-${r.id}`}</td>
                    <td className="py-2 pr-3 tabular-nums">{String(r.payment_date || "").slice(0, 10)}</td>
                    <td className="py-2 pr-3 font-mono text-[12px]">{r.claim_no || r.expense_claim_id || r.claim_id}</td>
                    <td className="py-2 pr-3">{r.emp_name || r.payee_name || "-"}</td>
                    <td className="py-2 pr-3">{r.payment_mode} {r.reference_no ? `(${r.reference_no})` : ""}</td>
                    <td className={`py-2 text-right tabular-nums font-medium ${(r.reversal_status || r.status) === "Reversed" ? "line-through text-rose-500" : "text-emerald-500"}`}>
                      {inr.format(r.amount)}
                    </td>
                    <td className="py-2 pl-3 text-right whitespace-nowrap space-x-1.5">
                      {r.voucher_no && (
                        <a
                          href={`/api/expenses/reimbursements?action=voucher_pdf&voucherNo=${encodeURIComponent(r.voucher_no)}`}
                          className="text-[11px] px-2 py-0.5 rounded border border-current/20"
                        >
                          RV PDF
                        </a>
                      )}
                      {(r.reversal_status || r.status) === "Reversed" ? (
                        <span className="text-[11px] text-rose-500">Reversed</span>
                      ) : canReimburse ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await fetch("/api/expenses/reimbursements", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "reverse", reimbursement_id: r.id, reason: "Authorized reimbursement reversal" }),
                            });
                            const j = await res.json().catch(() => ({}));
                            if (res.ok) {
                              setNotice({ type: "ok", text: "Reimbursement reversed." });
                              await loadFinanceData();
                            } else {
                              setNotice({ type: "err", text: j.error || "Failed to reverse reimbursement." });
                            }
                          }}
                          className="text-[11px] text-rose-500 hover:underline cursor-pointer"
                        >
                          Reverse
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className={`p-4 rounded-lg border ${cardBg} space-y-3`}>
            <h3 className={`text-[15px] font-semibold ${textHeader}`}>Employee Imprest &amp; Advances</h3>
            {canReimburse && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const emp = employees.find((x) => String(x.user_id || x.id) === advUserId);
                  const res = await fetch("/api/expenses/advances", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "issue",
                      user_id: advUserId || undefined,
                      employee_name: emp?.full_name || "Employee",
                      amount: Number(advAmount),
                      purpose: advPurpose || "Site / Travel Advance",
                      payment_mode: advMode,
                      account_id: advAccountId || accounts[0]?.id || "acc_bank_main",
                    }),
                  });
                  const j = await res.json().catch(() => ({}));
                  if (res.ok) {
                    setNotice({ type: "ok", text: `Advance ${j.advance_no || ""} issued.` });
                    setAdvAmount("");
                    setAdvPurpose("");
                    await loadFinanceData();
                  } else {
                    setNotice({ type: "err", text: j.error || "Failed to issue employee advance." });
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2"
              >
                <select required value={advUserId} onChange={(e) => setAdvUserId(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`}>
                  <option value="">Select Employee...</option>
                  {employees.map((em) => (
                    <option key={em.id} value={em.user_id || em.id}>{em.full_name} ({em.employee_id})</option>
                  ))}
                </select>
                <input required type="number" step="0.01" min="1" placeholder="Amount ₹" value={advAmount} onChange={(e) => setAdvAmount(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`} />
                <input placeholder="Purpose" value={advPurpose} onChange={(e) => setAdvPurpose(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`} />
                <select value={advAccountId || accounts[0]?.id || ""} onChange={(e) => setAdvAccountId(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <button type="submit" className="h-9 px-3 rounded-md bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[12px] font-medium cursor-pointer">
                  Issue Advance
                </button>
              </form>
            )}
            <div className="space-y-1.5 text-[12px]">
              {advances.map((a) => {
                const rem = a.status === "Reversed" ? 0 : Math.max(0, Number(a.amount || 0) - Number(a.adjusted_amount || 0) - Number(a.returned_amount || 0));
                return (
                  <div key={a.id} className={`p-2.5 rounded border ${subCardBg} flex flex-wrap items-center justify-between gap-2`}>
                    <span>
                      <strong>{a.advance_no}</strong> · {a.employee_name} · {a.purpose || "Advance"} [{a.status}]
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums">Issued: {inr.format(a.amount)} · Balance: <strong>{inr.format(rem)}</strong></span>
                      {canReimburse && rem > 0.01 && a.status !== "Reversed" && (
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await fetch("/api/expenses/advances", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "return_advance",
                                advance_id: a.id,
                                amount: rem,
                                account_id: accounts[0]?.id || "acc_bank_main",
                              }),
                            });
                            if (r.ok) { setNotice({ type: "ok", text: `Advance ${a.advance_no} returned.` }); await loadFinanceData(); }
                            else { const er = await r.json().catch(() => ({})); setNotice({ type: "err", text: er.error || "Return failed." }); }
                          }}
                          className="px-2 py-0.5 rounded border border-current/20 text-[11px] cursor-pointer"
                        >
                          Mark Returned
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 6. ACCOUNTS & CASH FLOW */}
      {activeTab === "accounts" && (
        <div className="space-y-4">
          <div className={`p-3 rounded-md border ${subCardBg} text-[12px] ${textMuted}`}>
            Note: Balances reflect recorded opening balances and posted ERP ledger entries (Recorded Net Cash Movement). Reconcile opening bank statements before treating as final bank balance.
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {accounts.map((a) => (
              <div key={a.id} className={`p-4 rounded-lg border ${cardBg}`}>
                <p className={`text-[12px] ${textMuted}`}>{a.account_type}</p>
                <p className={`text-[14px] font-semibold mt-0.5 ${textHeader}`}>{a.name}</p>
                <p className={`text-[18px] font-semibold tabular-nums mt-2 ${textHeader}`}>
                  Closing: {inr.format(a.closing_balance ?? a.opening_balance ?? 0)}
                </p>
                <p className={`text-[11px] tabular-nums mt-1 ${textMuted}`}>
                  Opening: {inr.format(a.period_opening_balance ?? a.opening_balance ?? 0)} · In: {inr.format(a.money_in ?? a.credits ?? 0)} · Out: {inr.format(a.money_out ?? a.debits ?? 0)}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form onSubmit={handleCreateAccount} className={`p-4 rounded-lg border ${cardBg} space-y-3`}>
              <h3 className={`text-[14px] font-semibold ${textHeader}`}>Add Bank / Cash Account</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input type="text" value={newAccName} onChange={(e) => setNewAccName(e.target.value)} placeholder="Account Name" className={`h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                <select value={newAccType} onChange={(e) => setNewAccType(e.target.value)} className={`h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}>
                  <option value="Bank">Bank</option>
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                </select>
                <input type="number" value={newAccOpening} onChange={(e) => setNewAccOpening(e.target.value)} placeholder="Opening ₹" className={`h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
              </div>
              <button type="submit" className="h-9 px-3.5 rounded-md bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[13px] font-medium cursor-pointer">
                Create Account
              </button>
            </form>

            <form onSubmit={handleRecordTx} className={`p-4 rounded-lg border ${cardBg} space-y-3`}>
              <h3 className={`text-[14px] font-semibold flex items-center gap-1.5 ${textHeader}`}>
                <ArrowRightLeft className="w-4 h-4" />
                <span>Record Income / Outflow Entry</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <select value={txType} onChange={(e) => setTxType(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`}>
                  <option value="Income">Other Income</option>
                  <option value="Interest Income">Interest Income</option>
                  <option value="Loan / Capital">Loan / Capital Inflow</option>
                  <option value="Vendor Refund">Vendor Refund</option>
                  <option value="Expense">Direct Expense</option>
                  <option value="Bank Charges">Bank Charges</option>
                  <option value="Supplier Advance">Supplier Advance</option>
                  <option value="Supplier Payment">Supplier Payment</option>
                  <option value="Refund">Customer Refund</option>
                  <option value="Loan Repayment">Loan Repayment</option>
                </select>
                <select value={txAccountId} onChange={(e) => setTxAccountId(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <input type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`} />
                <input type="number" step="0.01" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} placeholder="Amount ₹" className={`h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                <input type="text" value={txDesc} onChange={(e) => setTxDesc(e.target.value)} placeholder="Description" className={`h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
              </div>
              <button type="submit" className="h-9 px-3.5 rounded-md bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[13px] font-medium cursor-pointer">
                Post Entry
              </button>
            </form>
          </div>

          <div className={`p-4 rounded-lg border ${cardBg} space-y-3`}>
            <h3 className={`text-[14px] font-semibold ${textHeader}`}>Physical Cash Verification (No Auto-Balancing)</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const targetAcc = cvAccountId || accounts.find((a) => a.account_type === "Cash")?.id || accounts[0]?.id;
                if (!targetAcc || cvPhysicalCount === "") return;
                const res = await fetch("/api/finance/cash-verification", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "record_count",
                    account_id: targetAcc,
                    counted_cash: Number(cvPhysicalCount),
                    remarks: cvNotes || "Physical cash drawer count",
                  }),
                });
                const j = await res.json().catch(() => ({}));
                if (res.ok) {
                  setNotice({ type: "ok", text: `Cash verification recorded (Difference: ${inr.format(j.difference || 0)}).` });
                  setCvPhysicalCount("");
                  setCvNotes("");
                  await loadFinanceData();
                } else {
                  setNotice({ type: "err", text: j.error || "Failed to record physical cash count." });
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <select value={cvAccountId || accounts.find((a) => a.account_type === "Cash")?.id || accounts[0]?.id || ""} onChange={(e) => setCvAccountId(e.target.value)} className={`h-9 px-2 rounded-md border text-[12px] ${inputCls}`}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.account_type})</option>)}
              </select>
              <input type="number" step="0.01" required value={cvPhysicalCount} onChange={(e) => setCvPhysicalCount(e.target.value)} placeholder="Counted Cash (₹)" className={`h-9 px-2.5 rounded-md border text-[12px] ${inputCls}`} />
              <input type="text" value={cvNotes} onChange={(e) => setCvNotes(e.target.value)} placeholder="Denomination / Remarks" className={`h-9 px-2.5 rounded-md border text-[12px] ${inputCls}`} />
              <button type="submit" className="h-9 px-3 rounded-md border border-current/20 text-[12px] font-medium cursor-pointer">
                Record Cash Count
              </button>
            </form>
            {cashVerifications.length > 0 && (
              <div className="space-y-1 text-[12px]">
                {cashVerifications.slice(0, 5).map((cv) => (
                  <div key={cv.id} className={`p-2 rounded border ${subCardBg} flex flex-wrap items-center justify-between gap-2`}>
                    <span>{String(cv.verification_date).slice(0, 10)} · {cv.account_name || cv.account_id} · System {inr.format(cv.erp_book_balance ?? cv.system_balance ?? 0)} vs Count {inr.format(cv.counted_cash ?? cv.physical_count ?? 0)} · Diff: <strong>{inr.format(cv.difference ?? cv.variance ?? 0)}</strong> [{cv.status}]</span>
                    {Math.abs(Number(cv.difference ?? cv.variance ?? 0)) > 0.01 && cv.status !== "Adjusted" && (
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await fetch("/api/finance/cash-verification", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "post_adjustment", verification_id: cv.id, reason: "Explicit owner-approved cash adjustment" }),
                          });
                          if (r.ok) { setNotice({ type: "ok", text: "Cash variance adjustment posted to GL." }); await loadFinanceData(); }
                          else { const er = await r.json().catch(() => ({})); setNotice({ type: "err", text: er.error || "Failed to post adjustment." }); }
                        }}
                        className="px-2 py-0.5 rounded border border-current/20 text-[11px] cursor-pointer"
                      >
                        Post Explicit Adjustment
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <BankingReconciliationPanel isDark={isDark} onBalanceUpdated={() => void loadFinanceData()} />

          <div className={`p-4 rounded-lg border ${cardBg} overflow-x-auto`}>
            <h3 className={`text-[15px] font-semibold mb-3 ${textHeader}`}>Cash Flow Ledger ({transactions.length})</h3>
            <table className="w-full text-[13px] text-left">
              <thead className={`border-b ${borderCol} ${textMuted} text-[12px] font-medium`}>
                <tr>
                  <th className="py-2 pr-3">TX No</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Description</th>
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${borderCol}`}>
                {transactions.slice(0, 60).map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 pr-3 font-mono text-[12px]">{t.tx_no}</td>
                    <td className="py-2 pr-3 tabular-nums">{String(t.tx_date || "").slice(0, 10)}</td>
                    <td className="py-2 pr-3">{t.tx_type}</td>
                    <td className="py-2 pr-3">{t.description}</td>
                    <td className="py-2 pr-3">{t.account_name || "-"}</td>
                    <td className={`py-2 text-right tabular-nums font-medium ${t.tx_type === "Customer Receipt" || t.tx_type === "Income" ? "text-emerald-500" : "text-rose-500"}`}>
                      {inr.format(t.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 7. EMPLOYEES */}
      {activeTab === "employees" && (
        <div className={`p-4 rounded-lg border ${cardBg} space-y-4`}>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className={`text-[15px] font-semibold ${textHeader}`}>Employee Directory ({employees.length})</h3>
              <p className={`text-[12px] ${textMuted}`}>
                Employees reuse the secure ERP account and permission workflow with permanent YYYY-YY-AIA_NNNN IDs.
              </p>
            </div>
            {onOpenAddEmployee && (
              <button
                onClick={onOpenAddEmployee}
                className="h-9 px-3.5 rounded-md border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-[13px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Add Employee</span>
              </button>
            )}
          </div>

          {employees.length === 0 ? (
            <div className={`py-8 text-center border rounded-md ${subCardBg}`}>
              <p className={`text-[13px] ${textMuted}`}>No employees registered yet.</p>
              {onOpenAddEmployee && (
                <button
                  onClick={onOpenAddEmployee}
                  className="mt-3 h-8 px-3 rounded-md bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[12px] font-medium cursor-pointer"
                >
                  Add Employee
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] text-left">
                <thead className={`border-b ${borderCol} ${textMuted} text-[12px] font-medium`}>
                  <tr>
                    <th className="py-2 pr-3">Employee ID</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Designation</th>
                    <th className="py-2 pr-3">Department</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${borderCol}`}>
                  {employees.map((emp) => (
                    <tr key={emp.id}>
                      <td className="py-2.5 pr-3 font-mono text-[12px] font-medium">{emp.employee_id}</td>
                      <td className="py-2.5 pr-3 font-medium">{emp.full_name}</td>
                      <td className="py-2.5 pr-3">{emp.email}</td>
                      <td className="py-2.5 pr-3">{emp.role}</td>
                      <td className="py-2.5 pr-3">{emp.designation || "-"}</td>
                      <td className="py-2.5 pr-3">{emp.department || "-"}</td>
                      <td className="py-2.5 pr-3">{emp.employment_status || emp.account_status}</td>
                      <td className="py-2.5 text-right">
                        <button
                          onClick={() => {
                            setEditingEmployee(emp);
                            setEmpDesignation(emp.designation || "");
                            setEmpDepartment(emp.department || "");
                            setEmpMobile(emp.mobile || "");
                            setEmpStatus(emp.employment_status || "Active");
                          }}
                          className={`px-2 py-1 rounded border text-[11px] cursor-pointer ${subCardBg}`}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 7B. DOUBLE-ENTRY ACCOUNTING & STATEMENTS (CONTROLLED GATE) */}
      {activeTab === "accounting" && (
        <AccountingLedgerPanel isDark={isDark} currentUser={currentUser} />
      )}

      {/* 8. FINANCIAL REPORTS */}
      {activeTab === "reports" && (
        <div className={`p-4 rounded-lg border ${cardBg} space-y-4`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <select value={reportType} onChange={(e) => setReportType(e.target.value)} className={`h-8 px-2.5 rounded-md border text-[12px] ${inputCls}`}>
                <option value="order_financial_summary">01. Order Financial Summary (Consolidated)</option>
                <option value="order_register">Order Register</option>
                <option value="billing_unbilled">Billing &amp; Unbilled Statement</option>
                <option value="advance_payments">Advance &amp; Unallocated Payments</option>
                <option value="client_history">Client-Wise Orders</option>
                <option value="receivables">Outstanding Receivables</option>
                <option value="profitability">Order-Wise Profit</option>
                <option value="period_breakup_monthly">Monthly Breakup</option>
                <option value="period_breakup_quarterly">Quarterly Breakup</option>
                <option value="period_breakup_yearly">Yearly Breakup</option>
                <option value="expenses">Expense Report</option>
                <option value="cash_flow">Cash Flow Ledger</option>
                <option value="payment_reconciliation">Payment Reconciliation &amp; Exceptions</option>
              </select>
              <button onClick={loadReport} className={`h-9 px-3 rounded-md border text-[13px] font-medium cursor-pointer ${subCardBg}`}>
                Run Report
              </button>
            </div>
            {canExport && (
              <a
                href={`/api/finance/reports?type=${encodeURIComponent(reportType)}&fy=${encodeURIComponent(selectedFY)}&format=csv`}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[13px] font-medium"
              >
                <Download className="w-4 h-4" />
                <span>Export CSV</span>
              </a>
            )}
          </div>

          {reportData && (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] text-left">
                <thead className={`border-b ${borderCol} ${textMuted} text-[12px] font-medium`}>
                  <tr>
                    {reportData.headers.map((h) => (
                      <th key={h} className="py-2 pr-3 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className={`divide-y ${borderCol}`}>
                  {reportData.rows.map((r, i) => (
                    <tr key={i}>
                      {reportData.keys.map((key) => (
                        <td key={key} className="py-2 pr-3 whitespace-nowrap tabular-nums">
                          {String(r[key] ?? "-")}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {reportData.rows.length === 0 && (
                    <tr>
                      <td colSpan={reportData.headers.length} className={`py-8 text-center ${textMuted}`}>
                        No records for this report in {formatFYLabel(selectedFY)}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ADD / EDIT ORDER MODAL */}
      {orderModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto">
          <div className={`border rounded-lg max-w-4xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4 ${cardBg}`}>
            <div className={`flex items-center justify-between border-b pb-3 ${borderCol}`}>
              <h3 className={`text-[16px] font-semibold ${textHeader}`}>
                {editingOrderId ? "Edit Confirmed Order & Project Costs" : "Add Confirmed Business Order"}
              </h3>
              <button onClick={() => setOrderModalOpen(false)} className={`p-1 cursor-pointer ${textMuted}`}>
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editingOrderId && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOrderMode("quotation")}
                  className={`h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer border ${
                    orderMode === "quotation"
                      ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                      : `${subCardBg} ${textMuted}`
                  }`}
                >
                  From Existing Quotation
                </button>
                <button
                  type="button"
                  onClick={() => setOrderMode("manual")}
                  className={`h-8 px-3 rounded-md text-[12px] font-medium cursor-pointer border ${
                    orderMode === "manual"
                      ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                      : `${subCardBg} ${textMuted}`
                  }`}
                >
                  Manual Order Entry
                </button>
              </div>
            )}

            <form onSubmit={handleSaveOrder} className="space-y-4">
              {!editingOrderId && orderMode === "quotation" && (
                <div className={`p-3 rounded-md border ${subCardBg} space-y-2`}>
                  <label className={`block text-[12px] font-medium ${textMuted}`}>
                    Search &amp; Select Quotation (Auto-fills details; order is saved only when you click Save Order)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={quoteSearch}
                      onChange={(e) => setQuoteSearch(e.target.value)}
                      placeholder="Filter by quotation no or client..."
                      className={`h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}
                    />
                    <select
                      value={selectedQuoteId}
                      onChange={(e) => handleSelectQuotation(e.target.value)}
                      className={`sm:col-span-2 h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}
                    >
                      <option value="">Select quotation...</option>
                      {sortedQuotations.map((q) => (
                        <option key={q.id || q.quotation_no} value={q.id || q.quotation_no}>
                          {q.quotation_no} ({q.date}) — {q.client_name} — {inr.format(q.total || 0)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Section 1: Client Information */}
              <div className="space-y-2">
                <h4 className={`text-[13px] font-semibold ${textHeader}`}>Client Information</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Select Existing Client</label>
                    <select value={ordClientId} onChange={(e) => handleSelectManualClient(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}>
                      <option value="">-- Optional Client Lookup --</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Company Name *</label>
                    <input type="text" required value={ordClientName} onChange={(e) => setOrdClientName(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>GSTIN</label>
                    <input type="text" value={ordClientGstin} onChange={(e) => setOrdClientGstin(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                </div>
              </div>

              {/* Section 2: Order Information */}
              <div className="space-y-2">
                <h4 className={`text-[13px] font-semibold ${textHeader}`}>Order Information</h4>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Project / Order Name *</label>
                    <input type="text" required value={ordProjectName} onChange={(e) => setOrdProjectName(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Order Date *</label>
                    <input type="date" required value={ordDate} onChange={(e) => setOrdDate(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Order Status</label>
                    <select value={ordStatus} onChange={(e) => setOrdStatus(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}>
                      <option value="Confirmed">Confirmed</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                      <option value="Financially Closed">Financially Closed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Customer PO No</label>
                    <input type="text" value={ordCustPoNo} onChange={(e) => setOrdCustPoNo(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Customer PO Date</label>
                    <input type="date" value={ordCustPoDate} onChange={(e) => setOrdCustPoDate(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>PI Number</label>
                    <input type="text" value={ordPiNo} onChange={(e) => setOrdPiNo(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>Tax Invoice No</label>
                    <input type="text" value={ordTiNo} onChange={(e) => setOrdTiNo(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
                  </div>
                  <div>
                    <label className={`block text-[12px] mb-1 ${textMuted}`}>GST Rate (%)</label>
                    <select value={ordGstRate} onChange={(e) => setOrdGstRate(Number(e.target.value))} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}>
                      <option value={0}>0% (Exempt / Nil)</option>
                      <option value={5}>5% GST</option>
                      <option value={12}>12% GST</option>
                      <option value={18}>18% GST</option>
                      <option value={28}>28% GST</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 3: Product & Project Costing */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className={`text-[13px] font-semibold ${textHeader}`}>Product &amp; Project Costing</h4>
                  <button
                    type="button"
                    onClick={() =>
                      setOrdItems((prev) => [
                        ...prev,
                        { product_name: "", category: "Automation", qty: 1, selling_price: 0, manufacturing_cost_unit: 0, manufacturing_cost: 0, preserve_total_manufacturing_cost: false, installation_cost: 0, other_cost: 0 },
                      ])
                    }
                    className="text-[12px] text-[#52525B] dark:text-[#A1A1AA] font-medium cursor-pointer"
                  >
                    + Add Product Row
                  </button>
                </div>
                <div className="space-y-2">
                  {ordItems.map((it, idx) => {
                    const qtyNum = Number(it.qty);
                    const safeQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 0;
                    const sellUnit = Number.isFinite(Number(it.selling_price)) ? Number(it.selling_price) : 0;
                    const totalSelling = round2(safeQty * sellUnit);
                    const mfgUnit = Number.isFinite(Number(it.manufacturing_cost_unit)) ? Number(it.manufacturing_cost_unit) : 0;
                    const totalMfg = it.preserve_total_manufacturing_cost
                      ? round2(Number(it.manufacturing_cost || 0))
                      : round2(safeQty * mfgUnit);
                    const installOther = round2(Number(it.installation_cost || 0) + Number(it.other_cost || 0));
                    const totalDirectCost = round2(totalMfg + installOther);
                    const rowGrossProfit = round2(totalSelling - totalDirectCost);
                    const readOnlyCls = `${isDark ? "bg-zinc-900/60 border-zinc-800 text-zinc-300" : "bg-zinc-100 border-zinc-200 text-zinc-700"} w-full h-8 px-2 rounded border text-[12px] tabular-nums cursor-default`;

                    return (
                      <div key={idx} className={`p-2.5 rounded-md border ${subCardBg} space-y-2`}>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                          <div className="sm:col-span-5">
                            <label className={`block text-[11px] ${textMuted}`}>Product Name</label>
                            <input
                              type="text"
                              value={it.product_name}
                              onChange={(e) => setOrdItems((prev) => prev.map((x, i) => (i === idx ? { ...x, product_name: e.target.value } : x)))}
                              className={`w-full h-8 px-2 rounded border text-[12px] ${inputCls}`}
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className={`block text-[11px] ${textMuted}`}>Quantity</label>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={it.qty}
                              onChange={(e) => {
                                const nextQty = Number(e.target.value);
                                setOrdItems((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          qty: nextQty,
                                          manufacturing_cost: round2((Number.isFinite(nextQty) ? nextQty : 0) * Number(x.manufacturing_cost_unit || 0)),
                                          preserve_total_manufacturing_cost: false,
                                        }
                                      : x
                                  )
                                );
                              }}
                              className={`w-full h-8 px-2 rounded border text-[12px] tabular-nums ${inputCls}`}
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className={`block text-[11px] ${textMuted}`}>Selling Price / Unit</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={it.selling_price}
                              onChange={(e) => setOrdItems((prev) => prev.map((x, i) => (i === idx ? { ...x, selling_price: Number(e.target.value) } : x)))}
                              className={`w-full h-8 px-2 rounded border text-[12px] tabular-nums ${inputCls}`}
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className={`block text-[11px] ${textMuted}`}>Total Selling Price</label>
                            <input
                              type="text"
                              readOnly
                              tabIndex={-1}
                              value={inr.format(totalSelling)}
                              className={readOnlyCls}
                            />
                          </div>
                          <div className="sm:col-span-1 flex justify-end">
                            {ordItems.length > 1 && (
                              <button
                                type="button"
                                aria-label={`Delete Product Row ${idx + 1}`}
                                onClick={() => setOrdItems((prev) => prev.filter((_, i) => i !== idx))}
                                className="text-rose-500 p-1.5 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                          <div>
                            <label className={`block text-[11px] ${textMuted}`}>Mfg / Purchase / Unit</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={it.manufacturing_cost_unit}
                              onChange={(e) => {
                                const nextUnit = Number(e.target.value);
                                setOrdItems((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          manufacturing_cost_unit: nextUnit,
                                          manufacturing_cost: round2(Number(x.qty || 0) * (Number.isFinite(nextUnit) ? nextUnit : 0)),
                                          preserve_total_manufacturing_cost: false,
                                        }
                                      : x
                                  )
                                );
                              }}
                              className={`w-full h-8 px-2 rounded border text-[12px] tabular-nums ${inputCls}`}
                            />
                          </div>
                          <div>
                            <label className={`block text-[11px] ${textMuted}`}>Total Mfg Cost</label>
                            <input
                              type="text"
                              readOnly
                              tabIndex={-1}
                              value={inr.format(totalMfg)}
                              className={readOnlyCls}
                            />
                          </div>
                          <div>
                            <label className={`block text-[11px] ${textMuted}`}>Install + Other (Total)</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={round2(Number(it.installation_cost || 0) + Number(it.other_cost || 0))}
                              onChange={(e) => setOrdItems((prev) => prev.map((x, i) => (i === idx ? { ...x, installation_cost: Number(e.target.value), other_cost: 0 } : x)))}
                              className={`w-full h-8 px-2 rounded border text-[12px] tabular-nums ${inputCls}`}
                            />
                          </div>
                          <div>
                            <label className={`block text-[11px] ${textMuted}`}>Total Direct Cost</label>
                            <input
                              type="text"
                              readOnly
                              tabIndex={-1}
                              value={inr.format(totalDirectCost)}
                              className={readOnlyCls}
                            />
                          </div>
                          <div>
                            <label className={`block text-[11px] ${textMuted}`}>Gross Profit</label>
                            <input
                              type="text"
                              readOnly
                              tabIndex={-1}
                              value={inr.format(rowGrossProfit)}
                              className={`${readOnlyCls} font-semibold ${rowGrossProfit < 0 ? "!text-rose-500" : "!text-emerald-500"}`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className={`p-3 rounded-md border ${subCardBg} flex flex-wrap gap-4 text-[12px] tabular-nums`}>
                  <span>Basic: <strong>{inr.format(orderPreviewTotals.basic)}</strong></span>
                  <span>GST ({ordGstRate}%): <strong>{inr.format(orderPreviewTotals.gst)}</strong></span>
                  <span>Total: <strong>{inr.format(orderPreviewTotals.total)}</strong></span>
                  <span>Direct Cost: <strong>{inr.format(orderPreviewTotals.cost)}</strong></span>
                  <span className={orderPreviewTotals.profit < 0 ? "text-rose-500" : "text-emerald-500"}>
                    Gross Profit: <strong>{inr.format(orderPreviewTotals.profit)}</strong> ({orderPreviewTotals.margin.toFixed(2)}%)
                  </span>
                </div>
              </div>

              {/* Optional Maintenance */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowMaintenance(!showMaintenance)}
                  className={`flex items-center gap-1 text-[12px] font-medium ${textMuted} cursor-pointer`}
                >
                  {showMaintenance ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>Optional Maintenance Details</span>
                </button>
                {showMaintenance && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
                    <label className="flex items-center gap-2 text-[12px]">
                      <input type="checkbox" checked={maintRequired} onChange={(e) => setMaintRequired(e.target.checked)} />
                      <span>Maintenance Required</span>
                    </label>
                    <input type="text" value={maintType} onChange={(e) => setMaintType(e.target.value)} placeholder="Type (AMC)" className={`h-8 px-2 rounded border text-[12px] ${inputCls}`} />
                    <input type="number" value={maintRevenue} onChange={(e) => setMaintRevenue(e.target.value)} placeholder="Income ₹" className={`h-8 px-2 rounded border text-[12px] ${inputCls}`} />
                    <input type="number" value={maintCost} onChange={(e) => setMaintCost(e.target.value)} placeholder="Cost ₹" className={`h-8 px-2 rounded border text-[12px] ${inputCls}`} />
                  </div>
                )}
              </div>

              {orderModalError && (
                <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-400 flex items-start justify-between gap-2">
                  <span>{orderModalError}</span>
                  <button
                    type="button"
                    onClick={() => setOrderModalError(null)}
                    className="text-rose-400 hover:text-rose-300 text-xs font-medium cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <div className={`flex justify-end gap-2 pt-3 border-t ${borderCol}`}>
                <button type="button" onClick={() => setOrderModalOpen(false)} className={`h-9 px-4 rounded-md border text-[13px] cursor-pointer ${subCardBg}`}>
                  Cancel
                </button>
                <button type="submit" disabled={savingOrder} className="h-9 px-4 rounded-md border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-[13px] font-medium cursor-pointer">
                  {savingOrder ? "Saving..." : "Save Order"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Employee Edit Modal */}
      {editingEmployee && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form onSubmit={handleUpdateEmployee} className={`border rounded-lg max-w-md w-full p-5 space-y-3 ${cardBg}`}>
            <h3 className={`text-[15px] font-semibold ${textHeader}`}>
              Edit Employee &mdash; {editingEmployee.full_name} ({editingEmployee.employee_id})
            </h3>
            <input type="text" value={empDesignation} onChange={(e) => setEmpDesignation(e.target.value)} placeholder="Designation" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
            <input type="text" value={empDepartment} onChange={(e) => setEmpDepartment(e.target.value)} placeholder="Department" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
            <input type="text" value={empMobile} onChange={(e) => setEmpMobile(e.target.value)} placeholder="Mobile" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
            <select value={empStatus} onChange={(e) => setEmpStatus(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingEmployee(null)} className={`h-8 px-3 rounded-md border text-[12px] cursor-pointer ${subCardBg}`}>Cancel</button>
              <button type="submit" className="h-8 px-3 rounded-md bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[12px] font-medium cursor-pointer">Save</button>
            </div>
          </form>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModalClaim && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className={`border rounded-lg max-w-md w-full p-5 space-y-3 ${cardBg}`}>
            <h3 className={`text-[15px] font-semibold ${textHeader}`}>Reject Expense {rejectModalClaim.claim_no}</h3>
            <textarea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Enter mandatory rejection reason..." className={`w-full p-2.5 rounded-md border text-[13px] ${inputCls}`} />
            <div className="flex justify-end gap-2">
              <button onClick={() => setRejectModalClaim(null)} className={`h-8 px-3 rounded-md border text-[12px] cursor-pointer ${subCardBg}`}>Cancel</button>
              <button onClick={handleRejectClaim} className="h-8 px-3 rounded-md bg-rose-600 text-white text-[12px] font-medium cursor-pointer">Confirm Reject</button>
            </div>
          </div>
        </div>
      )}

      {/* Reimburse Modal */}
      {reimburseModalClaim && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className={`border rounded-lg max-w-md w-full p-5 space-y-3 ${cardBg}`}>
            <h3 className={`text-[15px] font-semibold ${textHeader}`}>Reimburse {reimburseModalClaim.claim_no}</h3>
            <div className="space-y-2">
              <input type="number" step="0.01" value={reimbAmount} onChange={(e) => setReimbAmount(e.target.value)} placeholder="Amount ₹" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
              <select value={reimbAccountId} onChange={(e) => setReimbAccountId(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <input type="text" value={reimbMode} onChange={(e) => setReimbMode(e.target.value)} placeholder="Payment Mode" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
              <input type="text" value={reimbRef} onChange={(e) => setReimbRef(e.target.value)} placeholder="UTR / Reference" className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
              <input type="date" value={reimbDate} onChange={(e) => setReimbDate(e.target.value)} className={`w-full h-9 px-2.5 rounded-md border text-[13px] ${inputCls}`} />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setReimburseModalClaim(null)} className={`h-8 px-3 rounded-md border text-[12px] cursor-pointer ${subCardBg}`}>Cancel</button>
              <button onClick={handleReimburseClaim} className="h-8 px-3 rounded-md bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[12px] font-medium cursor-pointer">Confirm Payout</button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Preview */}
      {previewReceipt && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={() => setPreviewReceipt(null)}>
          <div className={`border rounded-lg max-w-2xl w-full p-4 space-y-3 ${cardBg}`} onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between">
              <span className={`text-[13px] font-semibold ${textHeader}`}>Receipt Preview</span>
              <button onClick={() => setPreviewReceipt(null)} className="text-[12px] text-[#52525B] dark:text-[#A1A1AA] cursor-pointer">Close</button>
            </div>
            {previewReceipt.startsWith("data:application/pdf") || previewReceipt.toLowerCase().endsWith(".pdf") ? (
              <iframe src={previewReceipt} className="w-full h-[65vh] rounded bg-white" />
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
          module={
            activeTab === "employees" &&
            (hasPermission(currentUser, "employees.manage") || hasPermission(currentUser, "users.manage"))
              ? "employees"
              : "finance"
          }
          reportOptions={
            activeTab === "employees" &&
            (hasPermission(currentUser, "employees.manage") || hasPermission(currentUser, "users.manage"))
              ? [{ value: "employee_directory", label: "Employee Directory & Department Structure" }]
              : [
                  { value: "financial_summary", label: "Financial Summary & Profitability Overview" },
                  { value: "turnover_analysis", label: "Turnover & Monthly Revenue Analysis" },
                  { value: "order_register", label: "Confirmed Order Register" },
                  { value: "individual_order_statement", label: "Individual Order Statement" },
                  { value: "receivables", label: "Customer Receivables & Outstanding" },
                  { value: "payment_register", label: "Customer Payment Register" },
                  { value: "account_balances", label: "Account Balances & Credit Summary" },
                  { value: "account_statement", label: "Accounts & Cash Flow Statement" },
                  { value: "direct_cost_analysis", label: "Order-Wise Direct Cost & Margin Analysis" },
                  { value: "business_expenses", label: "Business Expenses & Margin Impact" },
                  { value: "customer_ledger", label: "Customer Financial Ledger Summary" },
                ]
          }
          defaultReportType={
            activeTab === "employees" &&
            (hasPermission(currentUser, "employees.manage") || hasPermission(currentUser, "users.manage"))
              ? "employee_directory"
              : "financial_summary"
          }
          onEmailReport={onEmailReport}
        />
      )}
      {workspaceOrderId && (
        <OrderWorkspaceModal
          orderId={workspaceOrderId}
          theme={theme}
          onClose={() => setWorkspaceOrderId(null)}
          onOrderUpdated={loadFinanceData}
          onRecordPayment={(ord) => {
            setWorkspaceOrderId(null);
            setActiveTab("payments");
            openRecordPaymentModal(ord.id, Number(ord.outstanding_amount || 0));
          }}
          onOpenChallanModule={(ordId) => {
            setWorkspaceOrderId(null);
            onOpenChallanModule?.(ordId);
          }}
          onOpenPurchaseModule={(ordId) => {
            setWorkspaceOrderId(null);
            onOpenPurchaseModule?.(ordId);
          }}
        />
      )}
      {waReminderOrder && (
        <LazyWhatsAppQuickShareModal
          isOpen={Boolean(waReminderOrder)}
          onClose={() => setWaReminderOrder(null)}
          theme={theme}
          docKind="ti"
          refNumber={waReminderOrder.order_no || "Order"}
          fileName={`Payment_Reminder_${String(waReminderOrder.order_no || "Order").replace(/[^a-zA-Z0-9._-]/g, "_")}.txt`}
          defaultRecipientName={waReminderOrder.client_name || ""}
          defaultPhone={waReminderOrder.client_contact || ""}
          defaultMessage={`Dear ${waReminderOrder.client_name || "Accounts Team"}, this is a polite reminder regarding Order ${waReminderOrder.order_no}. Current outstanding balance is ${inr.format(waReminderOrder.outstanding_amount || 0)}. Kindly share remittance confirmation at your convenience.`}
          contextTypeOverride="payment_reminder"
          contextData={{
            refNumber: waReminderOrder.order_no || undefined,
            customerName: waReminderOrder.client_name || undefined,
            amountLabel: inr.format(waReminderOrder.total_order_value || 0),
            outstandingLabel: inr.format(waReminderOrder.outstanding_amount || 0),
            attachmentStatus: "Text-only payment reminder via WhatsApp (no PDF attached)",
          }}
        />
      )}
      <ReconciliationReviewModal
        isOpen={reconModalOpen}
        onClose={() => setReconModalOpen(false)}
        onResolved={() => void loadFinanceData()}
        isDark={isDark}
      />
      {FINANCE_ENHANCEMENTS_ENABLED && drawer360.open && (
        <CustomerSupplier360Drawer
          open={drawer360.open}
          mode={drawer360.mode}
          entityKey={drawer360.entityKey}
          fy={selectedFY}
          isDark={isDark}
          onClose={() => setDrawer360((p) => ({ ...p, open: false }))}
        />
      )}
      {FINANCE_ENHANCEMENTS_ENABLED && insightsHubState.open && (
        <FinanceInsightsHub
          open={insightsHubState.open}
          initialTab={insightsHubState.tab}
          fy={selectedFY}
          isDark={isDark}
          defaultOrderTotal={insightsHubState.orderTotal}
          defaultReceived={insightsHubState.received}
          onClose={() => setInsightsHubState((p) => ({ ...p, open: false }))}
        />
      )}
      {FINANCE_ENHANCEMENTS_ENABLED && receiptPreviewPaymentId && (
        <PaymentReceiptPreviewModal
          paymentId={receiptPreviewPaymentId}
          isDark={isDark}
          onClose={() => setReceiptPreviewPaymentId(null)}
        />
      )}
    </div>
  );
}
