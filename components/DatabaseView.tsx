"use client";

import React, { useState } from "react";
import {
  Search,
  Download,
  Eye,
  Edit,
  Printer,
  Mail,
  Send,
  RotateCcw,
  Trash2,
  FileText,
  AlertTriangle,
  X,
  CheckCircle2,
} from "lucide-react";
import { Quotation } from "../lib/types";
import { buildQuotationPdfName, formatIsoToDdMmYyyy, inr } from "../lib/vba-engine";
import WhatsAppQuickShareModal from "./WhatsAppQuickShareModal";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import ContextualReportMenu from "./ContextualReportMenu";

interface DatabaseViewProps {
  quotations: Quotation[];
  theme?: "dark" | "light";
  onSelectQuotation: (q: Quotation) => void;
  onViewQuotation?: (q: Quotation) => void;
  onPrintQuotation?: (q: Quotation) => void;
  onReviseQuotation?: (q: Quotation) => void;
  onDeleteQuotation?: (id: string) => void;
}

export default function DatabaseView({
  quotations,
  theme = "dark",
  onSelectQuotation,
  onViewQuotation,
  onPrintQuotation,
  onReviseQuotation,
  onDeleteQuotation,
}: DatabaseViewProps) {
  const [search, setSearch] = useState("");
  const [filterState, setFilterState] = useState("all");
  const [deleteConfirmQuote, setDeleteConfirmQuote] = useState<Quotation | null>(null);
  const [waQuote, setWaQuote] = useState<Quotation | null>(null);
  const [notification, setNotification] = useState("");

  const isDark = theme === "dark";
  const cardBg = isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]";
  const inputBg = isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5] placeholder-[#AAB5C1]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] placeholder-[#62676D]";
  const textMuted = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";
  const textHeader = isDark ? "text-[#F1F3F5]" : "text-[#17191C]";
  const rowHover = isDark ? "hover:bg-[#232A31]" : "hover:bg-[#F4F6F8]";

  function showNotification(msg: string) {
    setNotification(msg);
    setTimeout(() => setNotification(""), 4000);
  }

  const filtered = quotations.filter((q) => {
    const qno = (q.quotation_no || "").toLowerCase();
    const client = (q.client_name || "").toLowerCase();
    const prod = (q.product_type || "").toLowerCase();
    const contact = (q.client_contact || "").toLowerCase();
    const term = search.toLowerCase();
    const matchesSearch = !term || qno.includes(term) || client.includes(term) || prod.includes(term) || contact.includes(term);

    if (filterState === "all") return matchesSearch;
    if (filterState === "mh") return matchesSearch && q.is_maharashtra;
    if (filterState === "interstate") return matchesSearch && !q.is_maharashtra;
    return matchesSearch;
  });

  function exportCSV() {
    const headers = [
      "Quotation No",
      "Date",
      "Client Name",
      "Product Type",
      "Contact",
      "Email",
      "Sub Total",
      "Tax",
      "Total",
      "Place of Supply",
      "PI Number",
      "Tax Invoice Number",
    ];
    const rows = filtered.map((q) => [
      `"${q.quotation_no}"`,
      `"${formatIsoToDdMmYyyy(q.date)}"`,
      `"${(q.client_name || "").replace(/"/g, '""')}"`,
      `"${(q.product_type || "").replace(/"/g, '""')}"`,
      `"${q.client_contact || ""}"`,
      `"${q.client_email || ""}"`,
      q.subtotal || 0,
      q.tax_amount || 0,
      q.total || 0,
      `"${q.place_of_supply || (q.is_maharashtra ? "27-Maharashtra" : "Inter-State")}"`,
      `"${q.pi_number || ""}"`,
      `"${q.tax_invoice_number || ""}"`,
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `AIA_Quotations_Master_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showNotification("Exported quotations master CSV.");
  }

  function handleEmail(q: Quotation) {
    const email = q.client_email || "sales@avenautomation.in";
    const subject = encodeURIComponent(`Quotation for ${q.product_type || "Gate Automation"} | AVEN INDUSTRIAL AUTOMATION`);
    const body = encodeURIComponent(
      `Dear Sir,\n\nPlease find attached our official quotation ${q.quotation_no} for ${q.product_type || "Industrial Automation System"}.\n\nRegards,\nAven Industrial Automation\nPhone: +91 8766918892`
    );
    window.open(`mailto:${email}?subject=${subject}&body=${body}`, "_blank");
  }

  function handleWhatsApp(q: Quotation) {
    setWaQuote(q);
  }

  function confirmDelete() {
    if (!deleteConfirmQuote) return;
    if (onDeleteQuotation && deleteConfirmQuote.id) {
      onDeleteQuotation(deleteConfirmQuote.id);
      showNotification(`Quotation ${deleteConfirmQuote.quotation_no} deleted successfully.`);
    }
    setDeleteConfirmQuote(null);
  }

  return (
    <div className={`border rounded-xl p-4 sm:p-6 transition-colors shadow-xs ${cardBg} space-y-4`}>
      {/* Top Header */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3 ${isDark ? "border-[#373F48]" : "border-[#AAB1BA]"}`}>
        <div>
          <h2 className={`text-[15px] sm:text-[16px] font-semibold flex items-center gap-2 ${textHeader}`}>
            <FileText className="w-4 h-4 text-[#62676D] dark:text-[#AAB5C1]" />
            <span>AIA ERP Quotation Master Database</span>
            <span className={`text-[11px] px-2 py-0.5 rounded-[6px] font-medium border ${isDark ? "bg-[#232A31] border-[#373F48] text-[#F1F3F5]" : "bg-[#F4F6F8] border-[#AAB1BA] text-[#17191C]"}`}>
              {filtered.length} Records
            </span>
          </h2>
          <p className={`text-xs mt-0.5 ${textMuted}`}>
            Live synchronized database records from Cloud Storage &bull; Status column hidden per design guidelines
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <div className="relative flex-1 sm:flex-initial">
            <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${textMuted}`} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search quote #, client, contact..."
              className={`w-full rounded-lg pl-8 pr-3 py-1.5 text-xs sm:w-56 focus:outline-none border ${inputBg}`}
            />
          </div>

          <select
            value={filterState}
            onChange={(e) => setFilterState(e.target.value)}
            className={`border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none cursor-pointer ${inputBg}`}
          >
            <option value="all">All States</option>
            <option value="mh">Maharashtra (Intra-State: CGST+SGST)</option>
            <option value="interstate">Inter-State (IGST 18%)</option>
          </select>

          <button
            onClick={exportCSV}
            className="flex items-center gap-1.5 bg-[#080808] dark:bg-[#E7EDF2] text-[#FFFFFF] dark:text-[#111418] hover:opacity-90 font-medium text-xs px-3 h-8 rounded-[6px] transition cursor-pointer"
            title="Export filtered records as CSV spreadsheet"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <ContextualReportMenu
            reportType="quotation_register"
            filters={{ search: search.trim() || undefined }}
            isDark={isDark}
            testId="quotations-master-report-menu"
            label="Quotation Register Reports"
          />
        </div>
      </div>

      {notification && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs px-3.5 py-2 rounded-lg flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notification}</span>
        </div>
      )}

      {/* Table (Status column intentionally removed per Section 4 instruction) */}
      <div className={`border rounded-[8px] overflow-x-auto w-full ${isDark ? "border-[#373F48]" : "border-[#AAB1BA]"}`}>
        <table className="w-full min-w-[850px] text-left text-xs border-collapse">
          <thead className={`border-b uppercase text-[10px] font-semibold tracking-wide ${isDark ? "bg-[#232A31] border-[#373F48] text-[#AAB5C1]" : "bg-[#F4F6F8] border-[#AAB1BA] text-[#62676D]"}`}>
            <tr>
              <th className="py-2 px-3">Quotation No</th>
              <th className="py-2 px-3">Date</th>
              <th className="py-2 px-3 max-w-[260px]">Client Company / Project</th>
              <th className="py-2 px-3">Product Category</th>
              <th className="py-2 px-3 text-right">Sub Total</th>
              <th className="py-2 px-3 text-right">Tax (GST)</th>
              <th className="py-2 px-3 text-right">Grand Total</th>
              <th className="py-2 px-3 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className={`divide-y ${isDark ? "divide-[#2E363F]" : "divide-[#E4E9EE]"}`}>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className={`py-8 text-center text-xs ${textMuted}`}>
                  No quotation records found matching &quot;{search}&quot;.
                </td>
              </tr>
            ) : (
              filtered.map((q) => (
                <tr
                  key={q.id || q.quotation_no}
                  onClick={() => onSelectQuotation(q)}
                  className={`transition cursor-pointer group ${rowHover}`}
                >
                  <td className={`py-2 px-3 font-mono font-semibold ${textHeader}`}>
                    {q.quotation_no}
                  </td>
                  <td className={`py-2 px-3 font-mono ${textMuted}`}>
                    {formatIsoToDdMmYyyy(q.date)}
                  </td>
                  <td className={`py-2 px-3 font-semibold max-w-[260px] break-words ${textHeader}`}>
                    <div className={`font-medium leading-tight ${textHeader}`}>{q.client_name || "Client Name"}</div>
                    {q.client_contact && (
                      <div className={`text-[10px] font-mono mt-0.5 ${textMuted}`}>Ph: {q.client_contact}</div>
                    )}
                    {q.client_address && (
                      <div className={`text-[10px] truncate max-w-[240px] leading-tight opacity-75 ${textMuted}`}>
                        {q.client_address}
                      </div>
                    )}
                  </td>
                  <td className={`py-2 px-3 ${isDark ? "text-[#CBD2D9]" : "text-[#323A43]"}`}>
                    {q.product_type || "Gate Automation"}
                  </td>
                  <td className={`py-2 px-3 text-right font-mono ${textMuted}`}>
                    {inr.format(q.subtotal || 0)}
                  </td>
                  <td className={`py-2 px-3 text-right font-mono ${textMuted}`}>
                    {inr.format(q.tax_amount || 0)}
                  </td>
                  <td className={`py-2 px-3 text-right font-mono font-semibold ${textHeader}`}>
                    {inr.format(q.total || 0)}
                  </td>
                  <td className="py-2 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-center gap-1">
                      {/* 1. View / Preview */}
                      <button
                        onClick={() => {
                          if (onViewQuotation) onViewQuotation(q);
                          else onSelectQuotation(q);
                        }}
                        className={`p-1.5 rounded-[6px] transition cursor-pointer ${isDark ? "text-[#AAB5C1] hover:text-[#F1F3F5] hover:bg-[#2B333C]" : "text-[#62676D] hover:text-[#17191C] hover:bg-[#E7ECF1]"}`}
                        title="View Official Quotation Document"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>

                      {/* 2. Edit in Workspace */}
                      <button
                        onClick={() => onSelectQuotation(q)}
                        className={`p-1.5 rounded-[6px] transition cursor-pointer ${isDark ? "text-[#AAB5C1] hover:text-[#F1F3F5] hover:bg-[#2B333C]" : "text-[#62676D] hover:text-[#17191C] hover:bg-[#E7ECF1]"}`}
                        title="Edit Quotation in Dashboard"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>

                      {/* 3. Revise (R1/R2) */}
                      {onReviseQuotation && (
                        <button
                          onClick={() => onReviseQuotation(q)}
                          className={`p-1.5 rounded-[6px] transition cursor-pointer ${isDark ? "text-[#AAB5C1] hover:text-[#F1F3F5] hover:bg-[#2B333C]" : "text-[#62676D] hover:text-[#17191C] hover:bg-[#E7ECF1]"}`}
                          title="Create Revision (-R1)"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* 4. Print / PDF */}
                      {onPrintQuotation && (
                        <button
                          onClick={() => {
                            onSelectQuotation(q);
                            setTimeout(() => onPrintQuotation(q), 100);
                          }}
                          className={`p-1.5 rounded-[6px] transition cursor-pointer ${isDark ? "text-[#AAB5C1] hover:text-emerald-400 hover:bg-[#2B333C]" : "text-[#62676D] hover:text-emerald-600 hover:bg-[#E7ECF1]"}`}
                          title="Export 2-Page Quotation PDF"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* 5. Zoho Email */}
                      <button
                        onClick={() => handleEmail(q)}
                        className={`p-1.5 rounded-[6px] transition cursor-pointer ${isDark ? "text-[#AAB5C1] hover:text-[#F1F3F5] hover:bg-[#2B333C]" : "text-[#62676D] hover:text-[#17191C] hover:bg-[#E7ECF1]"}`}
                        title="Send Email via Zoho"
                      >
                        <Mail className="w-3.5 h-3.5" />
                      </button>

                      {/* 6. WhatsApp */}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            onClick={() => handleWhatsApp(q)}
                            aria-label="Share quotation via WhatsApp"
                            className={`p-1.5 rounded-[6px] transition cursor-pointer ${isDark ? "text-[#AAB5C1] hover:text-emerald-400 hover:bg-[#2B333C]" : "text-[#62676D] hover:text-emerald-600 hover:bg-[#E7ECF1]"}`}
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Share via WhatsApp (AI Draft + Contacts)</TooltipContent>
                      </Tooltip>

                      {/* 7. Delete */}
                      {onDeleteQuotation && (
                        <button
                          onClick={() => setDeleteConfirmQuote(q)}
                          className={`p-1.5 rounded-[6px] transition cursor-pointer ${isDark ? "text-[#AAB5C1] hover:text-rose-400 hover:bg-[#2B333C]" : "text-[#62676D] hover:text-rose-600 hover:bg-[#E7ECF1]"}`}
                          title="Delete Quotation"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Delete Confirmation Modal */}
      {deleteConfirmQuote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className={`border rounded-[10px] p-4 max-w-md w-full shadow-2xl space-y-3 ${isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"}`}>
            <div className={`flex items-center justify-between border-b pb-2.5 ${isDark ? "border-[#373F48]" : "border-[#AAB1BA]"}`}>
              <div className="flex items-center gap-2 text-rose-500">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <h3 className="text-sm font-semibold">Confirm Quotation Deletion</h3>
              </div>
              <button
                onClick={() => setDeleteConfirmQuote(null)}
                className={`p-1 rounded-[6px] ${isDark ? "text-[#AAB5C1] hover:text-[#F1F3F5] hover:bg-[#2B333C]" : "text-[#62676D] hover:text-[#17191C] hover:bg-[#E7ECF1]"}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className={`text-xs leading-relaxed ${isDark ? "text-[#CBD2D9]" : "text-[#323A43]"}`}>
              Are you sure you want to permanently delete quotation{" "}
              <strong className={`font-mono ${textHeader}`}>{deleteConfirmQuote.quotation_no}</strong> for{" "}
              <strong className={textHeader}>{deleteConfirmQuote.client_name}</strong>?
            </p>
            <p className={`text-[11px] ${textMuted}`}>
              This action removes the quotation record from the system database.
            </p>

            <div className={`flex justify-end gap-2 pt-2 border-t ${isDark ? "border-[#373F48]" : "border-[#AAB1BA]"}`}>
              <button
                onClick={() => setDeleteConfirmQuote(null)}
                className={`px-3 py-1.5 rounded-[6px] text-xs font-semibold border transition cursor-pointer ${isDark ? "bg-[#232A31] border-[#373F48] text-[#F1F3F5] hover:bg-[#2B333C]" : "bg-[#F4F6F8] border-[#AAB1BA] text-[#17191C] hover:bg-[#E7ECF1]"}`}
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                className="px-3 py-1.5 rounded-[6px] text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white transition shadow-sm cursor-pointer"
              >
                Delete Quotation
              </button>
            </div>
          </div>
        </div>
      )}
      {waQuote && (
        <WhatsAppQuickShareModal
          isOpen={Boolean(waQuote)}
          onClose={() => setWaQuote(null)}
          theme={theme}
          docKind="quote"
          refNumber={waQuote.quotation_no}
          fileName={buildQuotationPdfName(waQuote.quotation_no, waQuote.date)}
          defaultRecipientName={waQuote.client_name || ""}
          defaultPhone={waQuote.client_contact || ""}
          companyId={waQuote.issuing_company_id || "primary"}
          contextData={{
            docKind: "QUOTATION",
            refNumber: waQuote.quotation_no,
            customerName: waQuote.client_name || undefined,
            productName: waQuote.product_type || undefined,
            amountLabel: inr.format(waQuote.total || 0),
          }}
        />
      )}
    </div>
  );
}
