"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MessageSquare,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { CompanyInfo, CompanyProfile, PurchaseOrder as POType, Quotation, User, Vendor } from "../lib/types";
import { useRegisterModuleRefresh } from "../contexts/SystemRefreshContext";
import { getManagementWorkspaceNav, hasPermission, normalizeRole } from "../lib/permissions";
import { inr } from "../lib/vba-engine";
import { resolveEffectiveCompany, toCompanySnapshot } from "../lib/company-profiles";
import IssuingCompanySelector from "./IssuingCompanySelector";
import PurchaseOrderForm from "./PurchaseOrderForm";
import { PageHeader } from "./ui/page-header";
import { StatusBadge } from "./ui/status-badge";
import { AVEN_SURFACES } from "../lib/design-system";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import ActionOverflowMenu from "./ActionOverflowMenu";
import ContextualReportMenu from "./ContextualReportMenu";

const LazyDelegatedManagement = dynamic(() => import("./AdminSettingsView"), { ssr: false });
const LazyReportDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });
const LazyDocShareToConnectModal = dynamic(() => import("./DocShareToConnectModal"), { ssr: false });
const LazyWhatsAppQuickShareModal = dynamic(() => import("./WhatsAppQuickShareModal"), { ssr: false });
const LazyProcurementAdvanced = dynamic(() => import("./ProcurementAdvancedPanel"), { ssr: false });
const LazyPurchaseBillsPanel = dynamic(() => import("./PurchaseBillsPanel"), { ssr: false });
const LazyDirectImportsPanel = dynamic(() => import("./DirectImportsPanel"), { ssr: false });

interface PurchaseOrdersWorkspaceProps {
  theme: "dark" | "light";
  company: CompanyInfo;
  companyProfiles?: CompanyProfile[];
  vendors: Vendor[];
  allQuotations: Quotation[];
  currentQuote: Quotation;
  poData: POType;
  setPoData: React.Dispatch<React.SetStateAction<POType>>;
  currentUser: User | null;
  enableReporting?: boolean;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string }) => void;
  onOpenVendorModal?: () => void;
  onPrintPo: (po: POType) => void;
  onEmailPo?: (po: POType) => void;
  onCompanyProfilesChanged?: () => void;
  onOpenUserManagement?: () => void;
  onOpenAuditLogs?: () => void;
  initialTab?: string;
  initialOrderId?: string;
}

export default function PurchaseOrdersWorkspace({
  theme,
  company,
  companyProfiles = [],
  vendors,
  allQuotations,
  currentQuote,
  poData,
  setPoData,
  currentUser,
  enableReporting = true,
  onEmailReport,
  onOpenVendorModal,
  onPrintPo,
  onEmailPo,
  onCompanyProfilesChanged,
  onOpenUserManagement,
  onOpenAuditLogs,
  initialTab,
  initialOrderId,
}: PurchaseOrdersWorkspaceProps) {
  const isDark = theme === "dark";
  const canonRole = normalizeRole(currentUser?.role);
  const isAdmin = canonRole === "Admin";
  const canCreatePo = isAdmin || hasPermission(currentUser, "purchase_order.create");
  const canSubmitPo = isAdmin || hasPermission(currentUser, "purchase_order.submit");
  const canSendMailPerm = hasPermission(currentUser, "mail.send");
  const canOpenReports =
    Boolean(enableReporting) &&
    (hasPermission(currentUser, "reports.view") || hasPermission(currentUser, "reports.export"));
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [shareDocOpen, setShareDocOpen] = useState(false);
  const [waShareOpen, setWaShareOpen] = useState(false);
  const mgmtNav = getManagementWorkspaceNav(currentUser);
  const hasIntegratedManagement = mgmtNav.canAccess && mgmtNav.integratedIntoView === "purchase_orders";
  const [workspaceSubTab, setWorkspaceSubTab] = useState<
    "overview" | "bills" | "supplier_payments" | "imports" | "procurement" | "receiving" | "vendors" | "reports" | "management"
  >(() =>
    initialTab === "bills" ? "bills" : initialTab === "payments" ? "supplier_payments" : initialTab === "imports" ? "imports" : "overview"
  );

  useEffect(() => {
    if (initialTab === "bills") setWorkspaceSubTab("bills");
    else if (initialTab === "payments") setWorkspaceSubTab("supplier_payments");
    else if (initialTab === "imports") setWorkspaceSubTab("imports");
    else if (initialTab === "orders") setWorkspaceSubTab("overview");
  }, [initialTab]);

  const [poList, setPoList] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [remarks, setRemarks] = useState("");
  const setNotice = (n: { type: "ok" | "err"; text: string } | null) => {
    if (!n) return;
    if (n.type === "ok") notify.success(n.text);
    else notify.error(n.text);
  };

  const poAbortRef = React.useRef<AbortController | null>(null);
  const loadPos = useCallback(async () => {
    poAbortRef.current?.abort();
    const ctrl = new AbortController();
    poAbortRef.current = ctrl;
    setLoading(true);
    try {
      const res = await fetch("/api/purchase-orders", { cache: "no-store", signal: ctrl.signal });
      if (ctrl.signal.aborted || !res.ok) return;
      const json = await res.json();
      if (!ctrl.signal.aborted && Array.isArray(json.items)) {
        setPoList(json.items);
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        // ignore transient error
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadPos();
    const onFocus = () => loadPos();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadPos]);

  useRegisterModuleRefresh("purchase_orders", async () => {
    await loadPos();
  });

  const activeDbPo = useMemo(() => {
    return (
      poList.find(
        (p) =>
          (poData.id && p.id === poData.id) ||
          (poData.po_number && p.po_number === poData.po_number)
      ) || null
    );
  }, [poList, poData.id, poData.po_number]);

  const approvalStatus: string = String(
    activeDbPo?.approval_status || (poData as any)?.approval_status || "Draft"
  );
  const currentPoVersion = Number(activeDbPo?.current_version ?? (poData as any)?.current_version ?? 1);
  const approvedPoVersion = Number(activeDbPo?.approved_version ?? (poData as any)?.approved_version ?? 0);
  const isApproved =
    approvalStatus === "Approved" && approvedPoVersion >= currentPoVersion;
  const pendingApprovalList = useMemo(
    () => poList.filter((p) => String(p.approval_status || "") === "Pending Approval"),
    [poList]
  );

  const cardBg = isDark
    ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]";
  const subCardBg = isDark
    ? "bg-[#232A31] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#F4F6F8] border-[#AAB1BA] text-[#17191C]";
  const textMuted = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";

  const handleSubmitForApproval = async () => {
    if (busyAction) return;
    setNotice(null);
    if (!poData.vendor_id && !poData.vendor_name) {
      setNotice({ type: "err", text: "Select an approved vendor before submitting for approval." });
      return;
    }
    setBusyAction(true);
    try {
      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...poData, submitForApproval: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Failed to submit Purchase Order for approval." });
        return;
      }
      if (json.item) setPoData(json.item);
      setNotice({ type: "ok", text: `Purchase Order ${poData.po_number} submitted for Admin approval.` });
      await loadPos();
    } catch {
      setNotice({ type: "err", text: "Failed to submit Purchase Order." });
    } finally {
      setBusyAction(false);
    }
  };

  const handleAdminDecision = async (poId: string, action: "approve" | "reject" | "request_changes") => {
    if (busyAction) return;
    setNotice(null);
    setBusyAction(true);
    try {
      const res = await fetch("/api/purchase-orders/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: poId, action, remarks }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Failed to update approval." });
        return;
      }
      if (json.item && poData.id === json.item.id) {
        setPoData(json.item);
      }
      setRemarks("");
      setNotice({ type: "ok", text: `Purchase Order updated: ${json.item?.approval_status || action}.` });
      await loadPos();
    } catch {
      setNotice({ type: "err", text: "Failed to process approval decision." });
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="px-[10px] py-2 sm:px-3.5 sm:py-2.5 md:px-4 max-w-7xl mx-auto w-full min-w-0 overflow-x-hidden space-y-2">
        <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 flex-1 min-w-0">
          {(
            [
              { id: "overview", label: "Overview (Quick PO)" },
              { id: "bills", label: "Purchase Bills" },
              { id: "supplier_payments", label: "Supplier Payments" },
              { id: "imports", label: "Direct Imports & BOE" },
              { id: "procurement", label: "Procurement (PR / RFQ)" },
              { id: "receiving", label: "Receiving (GRN / 3-Way Match)" },
              { id: "vendors", label: "Vendor 360" },
              { id: "reports", label: "Reports" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setWorkspaceSubTab(t.id)}
              className={`h-[30px] px-3 rounded-[6px] text-[12px] font-medium border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                workspaceSubTab === t.id
                  ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                  : isDark
                  ? "bg-[#101010] border-[#363636] text-[#B5B5B5] hover:text-[#FFFFFF]"
                  : "bg-[#FFFFFF] border-[#DADADA] text-[#525252] hover:text-[#080808]"
              }`}
            >
              {t.label}
            </button>
          ))}
          {hasIntegratedManagement && currentUser && (
            <button
              type="button"
              data-testid="apurchase-management-tab"
              onClick={() => setWorkspaceSubTab("management")}
              className={`h-[30px] px-3 rounded-[6px] text-[12px] font-medium border cursor-pointer transition-colors ${
                workspaceSubTab === "management"
                  ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                  : isDark
                  ? "bg-[#101010] border-[#363636] text-[#B5B5B5] hover:text-[#FFFFFF]"
                  : "bg-[#FFFFFF] border-[#DADADA] text-[#525252] hover:text-[#080808]"
              }`}
            >
              Workspace Management
            </button>
          )}
        </div>
        <div className="shrink-0 pb-1">
          <ContextualReportMenu
            reportType={workspaceSubTab === "imports" ? "import_register" : workspaceSubTab === "bills" ? "purchase_register" : workspaceSubTab === "supplier_payments" ? "supplier_payment_register" : "po_register"}
            isDark={isDark}
            testId="apurchase-report-menu"
            label="Purchase & PO report actions"
          />
        </div>
        </div>

      {hasIntegratedManagement && workspaceSubTab === "management" && currentUser ? (
        <LazyDelegatedManagement
          theme={theme}
          currentUser={currentUser}
          company={company}
          onCompanyProfilesChanged={onCompanyProfilesChanged}
          onOpenUserManagement={onOpenUserManagement || (() => {})}
          onOpenAuditLogs={onOpenAuditLogs || (() => {})}
        />
      ) : workspaceSubTab === "imports" ? (
        <LazyDirectImportsPanel
          isDark={isDark}
          canManage={canCreatePo}
          canPay={isAdmin || hasPermission(currentUser, "finance.payments") || canCreatePo}
        />
      ) : workspaceSubTab === "bills" || workspaceSubTab === "supplier_payments" ? (
        <LazyPurchaseBillsPanel
          mode={workspaceSubTab === "bills" ? "bills" : "payments"}
          theme={theme}
          initialOrderId={initialOrderId}
          canCreate={canCreatePo || isAdmin || hasPermission(currentUser, "finance.orders")}
          canPay={isAdmin || hasPermission(currentUser, "finance.payments") || canCreatePo}
          canVerifyItc={isAdmin || hasPermission(currentUser, "finance.accounts") || hasPermission(currentUser, "finance.reports")}
        />
      ) : workspaceSubTab !== "overview" && workspaceSubTab !== "management" ? (
        <LazyProcurementAdvanced
          section={workspaceSubTab}
          isDark={isDark}
          vendors={vendors}
          poList={poList}
        />
      ) : (
      <>
      {/* Approval Status & Action Bar */}
      <div className={`${AVEN_SURFACES.card} p-3 sm:p-4 space-y-3`}>
        <PageHeader
          title="Purchase Order Workflow"
          description={
            !isApproved
              ? "Admin approval required. Official PO generation, PDF download, printing, and email attachment are blocked until approved."
              : "Approved for official PO generation, PDF download, and email dispatch."
          }
          badge={
            <StatusBadge status={approvalStatus} />
          }
          actions={
            <div className="flex items-center gap-2">
              {canSubmitPo && approvalStatus !== "Approved" && approvalStatus !== "Pending Approval" && (
                <button
                  type="button"
                  onClick={handleSubmitForApproval}
                  disabled={busyAction}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 h-8 rounded-[8px] border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] text-[12.5px] font-medium cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{busyAction ? "Submitting..." : "Submit for Approval"}</span>
                </button>
              )}

              <ActionOverflowMenu
                testId="po-header-overflow"
                isDark={isDark}
                label="Purchase order actions"
                items={[
                  {
                    id: "export-share",
                    label: "Export & Share Report",
                    icon: Share2,
                    hidden: !canOpenReports,
                    testId: "po-report-export-btn",
                    onClick: () => setReportDialogOpen(true),
                  },
                  {
                    id: "share-connect",
                    label: "Share PO PDF to aConnect",
                    icon: Share2,
                    hidden: !isApproved || !hasPermission(currentUser, "connect.message"),
                    testId: "po-share-connect-btn",
                    onClick: () => setShareDocOpen(true),
                  },
                  {
                    id: "share-whatsapp",
                    label: "Share PO via WhatsApp",
                    icon: WhatsAppIcon,
                    hidden: !isApproved || (!isAdmin && !hasPermission(currentUser, "whatsapp.manual")),
                    testId: "po-share-whatsapp-btn",
                    onClick: () => setWaShareOpen(true),
                  },
                  {
                    id: "refresh",
                    label: "Refresh Purchase Orders",
                    icon: RefreshCw,
                    dividerBefore: true,
                    disabled: loading,
                    onClick: loadPos,
                  },
                ]}
              />
            </div>
          }
        />

        {activeDbPo?.approval_remarks && (
          <div className={`p-2.5 rounded-lg border text-xs ${subCardBg}`}>
            <span className="font-semibold">Admin Remarks: </span>
            <span>{activeDbPo.approval_remarks}</span>
          </div>
        )}

        {/* Admin PO Approval Queue */}
        {isAdmin && pendingApprovalList.length > 0 && (
          <div className={`p-3 rounded-lg border space-y-2.5 ${subCardBg}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <ShieldCheck className="w-4 h-4 text-[#525252] dark:text-[#B5B5B5]" />
                <span>Pending Purchase Order Approvals ({pendingApprovalList.length})</span>
              </div>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Optional approval / rejection remarks..."
                className={`px-2.5 py-1.5 rounded-[6px] border text-[13px] w-full sm:w-64 ${
                  isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder:text-[#B5B5B5]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder:text-[#525252]"
                }`}
              />
            </div>

            <div className="space-y-2">
              {pendingApprovalList.map((po) => (
                <div
                  key={po.id || po.po_number}
                  className={`p-2.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${cardBg}`}
                >
                  <div className="min-w-0 text-xs">
                    <div className="font-semibold">
                      {po.po_number} &bull; {po.vendor_name || "Vendor"} &bull;{" "}
                      <span className="font-mono">{inr.format(Number(po.total || 0))}</span>
                    </div>
                    <div className={`text-[11px] ${textMuted}`}>
                      Submitted by {po.submitted_by || po.created_by || "Purchase"} &bull;{" "}
                      {po.submitted_at ? new Date(po.submitted_at).toLocaleString() : po.po_date}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPoData(po)}
                      className={`px-2.5 py-1.5 rounded-[6px] border text-[11px] font-medium cursor-pointer ${subCardBg}`}
                    >
                      Open PO
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleAdminDecision(po.id || po.po_number, "approve")}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleAdminDecision(po.id || po.po_number, "request_changes")}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] text-[11px] font-medium cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" /> Request Changes
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleAdminDecision(po.id || po.po_number, "reject")}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-rose-500/40 bg-transparent hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-medium cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Unapproved PO Warning Banner */}
      {!isApproved && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818] text-[#525252] dark:text-[#B5B5B5] text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Admin approval required.</span>
        </div>
      )}

      {/* Issuing Company Profile Selector (Screen-only) */}
      {companyProfiles.length > 0 && (
        <div className="-mx-3 sm:-mx-6">
          <IssuingCompanySelector
            theme={theme}
            profiles={companyProfiles}
            selectedCompanyId={poData.issuing_company_id}
            effectiveCompany={resolveEffectiveCompany(poData, companyProfiles, company)}
            isLocked={Boolean(activeDbPo?.approval_status === "Approved")}
            lockReason="Purchase Order is Admin-approved; issuing company snapshot is locked."
            label="PO Issuing Company"
            onSelect={async (profile) => {
              const snap = toCompanySnapshot(profile);
              setPoData((prev) => ({
                ...prev,
                issuing_company_id: profile.id,
                company_snapshot: snap,
              }));
              if (!poData.id) {
                try {
                  let token = "";
                  try {
                    const raw = sessionStorage.getItem("aven_tab_session");
                    if (raw) token = JSON.parse(raw)?.token || "";
                  } catch {}
                  const res = await fetch(
                    `/api/company/next-number?companyId=${encodeURIComponent(profile.id)}&date=${encodeURIComponent(poData.po_date || "")}`,
                    { headers: token ? { "x-tab-session": token } : {} }
                  );
                  if (res.ok) {
                    const nextNums = await res.json();
                    if (nextNums?.po_number) {
                      setPoData((prev) => ({ ...prev, po_number: nextNums.po_number }));
                    }
                  }
                } catch {}
              }
            }}
          />
        </div>
      )}

      {/* Existing Protected Purchase Order Form & Preview (Unmodified) */}
      <div className="apurchase-form-shell">
      <PurchaseOrderForm
        theme={theme}
        company={resolveEffectiveCompany(poData, companyProfiles, company)}
        vendors={vendors}
        allQuotations={allQuotations}
        currentQuote={currentQuote}
        poData={poData}
        setPoData={setPoData}
        canCreatePo={canCreatePo}
        canExportPdf={isApproved}
        canSendEmail={isApproved && canSendMailPerm}
        onOpenVendorModal={onOpenVendorModal}
        onPrintPo={(po) => {
          if (!isApproved) {
            setNotice({ type: "err", text: "Admin approval required before generating official PO PDF." });
            return;
          }
          onPrintPo(po);
        }}
        onEmailPo={(po) => {
          if (!isApproved) {
            setNotice({ type: "err", text: "Admin approval required before emailing official PO." });
            return;
          }
          if (onEmailPo) onEmailPo(po);
        }}
      />
      </div>
      </>
      )}

      {reportDialogOpen && (
        <LazyReportDialog
          isOpen={reportDialogOpen}
          onClose={() => setReportDialogOpen(false)}
          theme={theme}
          currentUser={currentUser}
          module="purchase_orders"
          reportOptions={[
            { value: "po_register", label: "Purchase Order Register" },
            { value: "pending_approval", label: "Purchase Orders Pending Approval" },
            { value: "vendor_directory", label: "Approved Vendor & Supplier Directory" },
          ]}
          defaultReportType="po_register"
          onEmailReport={onEmailReport}
        />
      )}
      {shareDocOpen && (
        <LazyDocShareToConnectModal
          isOpen={shareDocOpen}
          onClose={() => setShareDocOpen(false)}
          theme={theme}
          docKind="po"
          refNumber={poData.po_number || "PO-Draft"}
          fileName={`${(poData.po_number || "Purchase_Order").replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`}
          getElements={() => [document.getElementById("export_po")]}
          moduleName="purchase_orders"
          recordId={poData.id || poData.po_number}
        />
      )}
      {waShareOpen && isApproved && (
        <LazyWhatsAppQuickShareModal
          isOpen={waShareOpen}
          onClose={() => setWaShareOpen(false)}
          theme={theme}
          docKind="po"
          refNumber={poData.po_number || "PO"}
          fileName={`${(poData.po_number || "Purchase_Order").replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`}
          defaultRecipientName={poData.vendor_name || ""}
          defaultPhone={poData.vendor_phone || vendors.find((v) => v.name === poData.vendor_name)?.phone || ""}
          companyId={poData.issuing_company_id || "primary"}
          contextData={{
            docKind: "PO",
            refNumber: poData.po_number || "PO",
            vendorName: poData.vendor_name || undefined,
            attachmentStatus: "Approved Purchase Order PDF ready to download/attach",
          }}
          getElements={() => [document.getElementById("export_po")]}
        />
      )}
    </div>
  );
}
