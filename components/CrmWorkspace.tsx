"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  FilePlus2,
  Loader2,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import RecordLinksTimeline from "./RecordLinksTimeline";
import SharedTasksPanel from "./SharedTasksPanel";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import WhatsAppQuickShareModal from "./WhatsAppQuickShareModal";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import ContextualReportMenu from "./ContextualReportMenu";

interface CrmWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  onCreateQuotationFromLead?: (prefill: {
    client_name: string;
    client_gstin: string;
    client_contact: string;
    client_email: string;
    client_address: string;
    subject: string;
    lead_id: string;
  }) => void;
}

const STAGES = [
  "New Enquiry",
  "Qualified",
  "Requirement Confirmed",
  "Quotation Sent",
  "Negotiation",
  "Won",
  "Lost",
];

export default function CrmWorkspace({
  theme,
  currentUser,
  onCreateQuotationFromLead,
}: CrmWorkspaceProps) {
  const isDark = theme === "dark";
  const canEdit =
    isCanonicalAdminSubject(currentUser) ||
    hasPermission(currentUser, "crm.manage") ||
    hasPermission(currentUser, "quotations.create");

  const [tab, setTab] = useState<"pipeline" | "customer360" | "site_visits">("pipeline");
  const [loading, setLoading] = useState(true);
  const [leads, setLeads] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [siteVisits, setSiteVisits] = useState<any[]>([]);
  const [selectedLead, setSelectedLead] = useState<any>(null);
  const [selectedClientId, setSelectedClientId] = useState<string>("");
  const [customer360, setCustomer360] = useState<any>(null);
  const [searchQ, setSearchQ] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<"lead" | "client">("lead");
  const [showNewClient, setShowNewClient] = useState(false);
  const [clientForm, setClientForm] = useState({
    name: "",
    contact: "",
    email: "",
    gstin: "",
    address: "",
    place_of_supply: "27-Maharashtra",
  });
  const [waLead, setWaLead] = useState<any>(null);
  const [dupCandidates, setDupCandidates] = useState<any[] | null>(null);
  const [form, setForm] = useState({
    companyName: "",
    gstin: "",
    contactName: "",
    email: "",
    phone: "",
    city: "",
    state: "27-Maharashtra",
    productInterest: "",
    estimatedValue: "",
    source: "Direct",
  });
  const [visitForm, setVisitForm] = useState({
    leadId: "",
    siteAddress: "",
    visitDate: new Date().toISOString().slice(0, 10),
    electricalSpecs: "",
    civilRequirements: "",
    constraints: "",
    followUpActions: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);

  const loadCrm = useCallback(async () => {
    setLoading(true);
    try {
      const qs = searchQ.trim() ? `?q=${encodeURIComponent(searchQ.trim())}` : "";
      const res = await fetch(`/api/crm${qs}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setLeads(d.leads || []);
        setCustomers(d.customers || []);
        setSiteVisits(d.siteVisits || []);
      }
    } finally {
      setLoading(false);
    }
  }, [searchQ]);

  useEffect(() => {
    loadCrm();
  }, [loadCrm]);

  useEffect(() => {
    if (tab !== "customer360" || !selectedClientId) return;
    fetch(`/api/crm?clientId=${encodeURIComponent(selectedClientId)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setCustomer360(d);
      });
  }, [tab, selectedClientId]);

  const submitLead = async (confirmDuplicate = false) => {
    setSaving(true);
    try {
      const res = await fetch("/api/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_lead",
          ...form,
          estimatedValue: Number(form.estimatedValue || 0),
          confirmDuplicate,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.status === 409 && d.code === "DUPLICATE_WARNING") {
        setDupCandidates(d.duplicates || []);
        toast.warning("Possible duplicate customer/lead found. Review before saving.");
        return;
      }
      if (!res.ok) {
        toast.error(d.error || "Unable to create lead.");
        return;
      }
      toast.success(`Enquiry ${d.lead?.lead_no || ""} created.`);
      setDupCandidates(null);
      setShowNew(false);
      setForm({
        companyName: "",
        gstin: "",
        contactName: "",
        email: "",
        phone: "",
        city: "",
        state: "27-Maharashtra",
        productInterest: "",
        estimatedValue: "",
        source: "Direct",
      });
      await loadCrm();
    } finally {
      setSaving(false);
    }
  };

  const handleStageChange = async (lead: any, nextStage: string) => {
    let lossReason = "";
    if (nextStage === "Lost") {
      const promptReason =
        typeof window !== "undefined" ? window.prompt("Enter mandatory loss reason (min 3 chars):") : "";
      if (!promptReason || promptReason.trim().length < 3) return;
      lossReason = promptReason.trim();
    }
    const res = await fetch("/api/crm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_stage", id: lead.id, stage: nextStage, lossReason }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(d.error || "Stage update failed.");
      return;
    }
    toast.success(`Moved ${lead.lead_no} to ${nextStage}.`);
    if (selectedLead?.id === lead.id) setSelectedLead(d.lead);
    await loadCrm();
  };

  const surfaceCls = `rounded-[8px] border ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  return (
    <div className="p-2.5 sm:p-4 max-w-7xl mx-auto space-y-2.5">
      <div className={`${surfaceCls} p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5`}>
        <div>
          <div className="flex items-center gap-2">
            <UsersRound className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              aCRM — Enquiries, Pipeline, Site Visits & Customer 360
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Track industrial automation leads, prevent duplicates, log site measurements, and convert enquiries into quotations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search company, GSTIN, lead..."
            className={`${inputCls} w-48`}
          />
          {canEdit && (
            <button
              type="button"
              onClick={() => setShowNew((p) => !p)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] text-[12px] font-medium cursor-pointer ${
                isDark ? "bg-[#E7EDF2] text-[#111418]" : "bg-[#080808] text-[#FFFFFF]"
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              New Enquiry
            </button>
          )}
          <ContextualReportMenu
            reportType="crm_enquiries_visits"
            filters={{ search: searchQ.trim() || undefined }}
            isDark={isDark}
            testId="acrm-report-menu"
            label="CRM report actions"
          />
          <button
            type="button"
            onClick={loadCrm}
            className={`h-8 px-2.5 rounded-[6px] border cursor-pointer ${
              isDark ? "border-[#373F48] hover:bg-[#232A31]" : "border-[#AAB1BA] hover:bg-[#F4F6F8]"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {showNew && canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitLead(false);
          }}
          className={`${surfaceCls} p-4 space-y-3`}
        >
          <div className="flex items-center justify-between gap-2 pb-1">
            <span className="text-[12px] font-semibold">New Customer Enquiry</span>
            <button
              type="button"
              onClick={() => {
                setPickerTarget("lead");
                setPickerOpen(true);
              }}
              title="Prefill from Unified Directory or Google Contacts"
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-[7px] border text-[11px] font-medium cursor-pointer ${
                isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
              }`}
            >
              <UsersRound className="w-3.5 h-3.5" />
              Pick from Directory / Google
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input required placeholder="Company Name *" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} className={`${inputCls} sm:col-span-2`} />
            <input placeholder="GSTIN" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} className={inputCls} />
            <input placeholder="Contact Person" value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} className={inputCls} />
            <input type="email" placeholder="Work Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} />
            <input placeholder="Phone / WhatsApp" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
            <input placeholder="Requirement / Machine Type" value={form.productInterest} onChange={(e) => setForm({ ...form, productInterest: e.target.value })} className={inputCls} />
            <div className="flex gap-2">
              <input type="number" placeholder="Est. Value ₹" value={form.estimatedValue} onChange={(e) => setForm({ ...form, estimatedValue: e.target.value })} className={`${inputCls} flex-1 min-w-0`} />
              <button type="submit" disabled={saving} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium shrink-0 ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                {saving ? "..." : "Create"}
              </button>
            </div>
          </div>

          {dupCandidates && dupCandidates.length > 0 && (
            <div className="p-3 rounded-[10px] border border-amber-500/40 bg-amber-500/10 text-[12px] space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                Potential Duplicate Record(s) Detected:
              </div>
              {dupCandidates.map((d) => (
                <div key={d.id}>
                  {d.lead_no} · <strong>{d.company_name}</strong> ({d.stage}) {d.gstin || d.email || d.phone}
                </div>
              ))}
              <button
                type="button"
                onClick={() => submitLead(true)}
                className="h-7 px-2.5 rounded-[7px] text-[11.5px] font-medium border border-amber-500/50"
              >
                Confirm Create Anyway
              </button>
            </div>
          )}
        </form>
      )}

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {(
          [
            { id: "pipeline", label: `Enquiries & Pipeline (${leads.length})` },
            { id: "customer360", label: `Customer 360 (${customers.length})` },
            { id: "site_visits", label: `Site Visits (${siteVisits.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`h-8 px-3 rounded-[8px] text-[12px] font-medium border whitespace-nowrap shrink-0 cursor-pointer ${
              tab === t.id
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading && leads.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading CRM workspace...
        </div>
      ) : tab === "pipeline" ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className={`${surfaceCls} p-4 lg:col-span-2 space-y-2`}>
            {leads.length === 0 ? (
              <div className="py-8 text-center text-[13px] opacity-60">No enquiries recorded yet.</div>
            ) : (
              leads.map((l) => (
                <div
                  key={l.id}
                  onClick={() => setSelectedLead(l)}
                  className={`p-3 rounded-[10px] border cursor-pointer transition-colors ${
                    selectedLead?.id === l.id
                      ? isDark ? "border-white/35 bg-white/[0.08]" : "border-black/30 bg-black/[0.05]"
                      : isDark ? "border-white/10 hover:bg-white/[0.04]" : "border-black/10 hover:bg-black/[0.02]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] opacity-65 mr-2">{l.lead_no}</span>
                      <span className="font-semibold text-[13.5px]">{l.company_name}</span>
                      <div className="text-[11.5px] opacity-65 mt-0.5">
                        {l.contact_name || "-"} · {l.product_interest || "Industrial System"} · Est. ₹
                        {Number(l.estimated_value || 0).toLocaleString("en-IN")}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={l.stage}
                        disabled={!canEdit}
                        onChange={(e) => handleStageChange(l, e.target.value)}
                        className={`${inputCls} h-7 text-[11px]`}
                      >
                        {STAGES.map((st) => (
                          <option key={st} value={st}>{st}</option>
                        ))}
                      </select>
                      {onCreateQuotationFromLead && (
                        <button
                          type="button"
                          onClick={() =>
                            onCreateQuotationFromLead({
                              client_name: l.company_name,
                              client_gstin: l.gstin || "",
                              client_contact: l.phone || l.contact_name || "",
                              client_email: l.email || "",
                              client_address: [l.city, l.state].filter(Boolean).join(", "),
                              subject: l.product_interest || "",
                              lead_id: l.id,
                            })
                          }
                          title="Create Quotation in aQuote"
                          className={`h-7 px-2 rounded-[7px] text-[11px] font-medium border ${
                            isDark ? "border-white/20 hover:bg-white/10" : "border-black/20 hover:bg-black/5"
                          }`}
                        >
                          <FilePlus2 className="w-3.5 h-3.5 inline mr-1" />
                          Quote
                        </button>
                      )}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => setWaLead(l)}
                            aria-label="Share lead follow-up via WhatsApp"
                            className={`h-8 w-8 rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${
                              isDark ? "border-white/20 hover:bg-white/10" : "border-black/20 hover:bg-black/5"
                            }`}
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>WhatsApp Follow-up (with aWrite AI)</TooltipContent>
                      </Tooltip>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-4">
            {selectedLead ? (
              <>
                <div className={`${surfaceCls} p-4 space-y-2 text-[12px]`}>
                  <div className="font-semibold text-[14px]">{selectedLead.company_name}</div>
                  <div>Lead: {selectedLead.lead_no} · Stage: {selectedLead.stage}</div>
                  <div>GSTIN: {selectedLead.gstin || "-"}</div>
                  <div>Email: {selectedLead.email || "-"} · Phone: {selectedLead.phone || "-"}</div>
                  {selectedLead.phone && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch("/api/whatsapp", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "prepare_manual_link",
                            phone: selectedLead.phone,
                            recipientName: selectedLead.contact_name || selectedLead.company_name,
                            leadId: selectedLead.id,
                            messageText: `Hello ${selectedLead.contact_name || selectedLead.company_name}, following up on your enquiry ${selectedLead.lead_no} with AVEN360.`,
                          }),
                        });
                        const d = await res.json().catch(() => ({}));
                        if (res.ok && d.waLink && typeof window !== "undefined") {
                          window.open(d.waLink, "_blank", "noopener,noreferrer");
                          toast.success("Manual WhatsApp link prepared.");
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[7px] text-[11.5px] font-medium border ${
                        isDark ? "border-white/20 hover:bg-white/10" : "border-black/20 hover:bg-black/5"
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Open WhatsApp Follow-up
                    </button>
                  )}
                </div>
                <SharedTasksPanel isDark={isDark} compact entityType="lead" entityId={selectedLead.id} entityRef={selectedLead.lead_no} />
                <RecordLinksTimeline entityType="lead" entityId={selectedLead.id} entityRef={selectedLead.lead_no} isDark={isDark} />
              </>
            ) : (
              <div className={`${surfaceCls} p-6 text-center text-[12.5px] opacity-60`}>
                Select an enquiry to view linked quotes, follow-up tasks, WhatsApp quick message, and activity timeline.
              </div>
            )}
          </div>
        </div>
      ) : tab === "customer360" ? (
        <div className={surfaceCls + " p-4 space-y-3"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[14px]">
              <Building2 className="w-4 h-4" />
              Customer 360 Workspace
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowNewClient((v) => !v)}
                  className={`h-8 px-2.5 rounded-[8px] border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                    isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" /> Quick Add Client
                </button>
              )}
              <select value={selectedClientId} onChange={(e) => setSelectedClientId(e.target.value)} className={inputCls}>
                <option value="">Choose Customer...</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          </div>
          {showNewClient && canEdit && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!clientForm.name.trim()) return;
                const res = await fetch("/api/clients", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(clientForm),
                });
                const d = await res.json().catch(() => ({}));
                if (!res.ok) {
                  toast.error(d.error || "Could not create client.");
                  return;
                }
                toast.success("Client added to Customer 360.");
                setShowNewClient(false);
                setClientForm({ name: "", contact: "", email: "", gstin: "", address: "", place_of_supply: "27-Maharashtra" });
                await loadCrm();
              }}
              className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold">Add Customer Master Record</span>
                <button
                  type="button"
                  onClick={() => {
                    setPickerTarget("client");
                    setPickerOpen(true);
                  }}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-[7px] border text-[11px] font-medium cursor-pointer ${
                    isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                  }`}
                >
                  <UsersRound className="w-3.5 h-3.5" />
                  Pick from Directory / Google
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <input required placeholder="Company Name *" value={clientForm.name} onChange={(e) => setClientForm({ ...clientForm, name: e.target.value })} className={inputCls} />
                <input placeholder="Contact / Phone" value={clientForm.contact} onChange={(e) => setClientForm({ ...clientForm, contact: e.target.value })} className={inputCls} />
                <input type="email" placeholder="Email" value={clientForm.email} onChange={(e) => setClientForm({ ...clientForm, email: e.target.value })} className={inputCls} />
                <input placeholder="GSTIN" value={clientForm.gstin} onChange={(e) => setClientForm({ ...clientForm, gstin: e.target.value })} className={inputCls} />
                <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                  Save Client
                </button>
              </div>
            </form>
          )}
          {customer360?.customer ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px]">
              <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 space-y-1">
                <div className="font-semibold text-[13px]">{customer360.customer.name}</div>
                <div>GSTIN: {customer360.customer.gstin || "-"}</div>
                <div>Email: {customer360.customer.email || "-"}</div>
                <div>Contact: {customer360.customer.contact || "-"}</div>
              </div>
              <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 space-y-1">
                <div className="font-semibold">Quotations ({customer360.quotations?.length || 0})</div>
                {(customer360.quotations || []).slice(0, 6).map((q: any) => (
                  <div key={q.id}>{q.quotation_no} · {q.status} · ₹{Number(q.total || 0).toFixed(0)}</div>
                ))}
              </div>
              <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 space-y-1">
                <div className="font-semibold">
                  Projects ({customer360.projects?.length || 0}) & Service ({customer360.serviceTickets?.length || 0})
                </div>
                {(customer360.projects || []).slice(0, 4).map((p: any) => (
                  <div key={p.id}>{p.project_no} · {p.status} ({p.progress_percent}%)</div>
                ))}
                {(customer360.serviceTickets || []).slice(0, 4).map((t: any) => (
                  <div key={t.id}>{t.ticket_no} · {t.status}</div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-6 text-center text-[12.5px] opacity-60">Select a customer above to inspect complete lifecycle records.</div>
          )}
        </div>
      ) : (
        <div className={`${surfaceCls} p-4 space-y-3`}>
          {canEdit && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await fetch("/api/crm", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "create_site_visit", ...visitForm }),
                });
                if (res.ok) {
                  toast.success("Site visit logged.");
                  setVisitForm({ leadId: "", siteAddress: "", visitDate: new Date().toISOString().slice(0, 10), electricalSpecs: "", civilRequirements: "", constraints: "", followUpActions: "", notes: "" });
                  await loadCrm();
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <select value={visitForm.leadId} onChange={(e) => setVisitForm({ ...visitForm, leadId: e.target.value })} className={inputCls}>
                <option value="">Linked Enquiry (optional)...</option>
                {leads.map((l) => <option key={l.id} value={l.id}>{l.lead_no} — {l.company_name}</option>)}
              </select>
              <input required placeholder="Factory / Site Address" value={visitForm.siteAddress} onChange={(e) => setVisitForm({ ...visitForm, siteAddress: e.target.value })} className={inputCls} />
              <input placeholder="Electrical / Power Specs (e.g. 415V 3-Phase)" value={visitForm.electricalSpecs} onChange={(e) => setVisitForm({ ...visitForm, electricalSpecs: e.target.value })} className={inputCls} />
              <input placeholder="Civil / Floor Clearance Notes" value={visitForm.civilRequirements} onChange={(e) => setVisitForm({ ...visitForm, civilRequirements: e.target.value })} className={inputCls} />
              <input placeholder="Site Constraints / Access" value={visitForm.constraints} onChange={(e) => setVisitForm({ ...visitForm, constraints: e.target.value })} className={inputCls} />
              <input placeholder="Follow-up Action" value={visitForm.followUpActions} onChange={(e) => setVisitForm({ ...visitForm, followUpActions: e.target.value })} className={inputCls} />
              <input placeholder="Measurements & Engineer Notes" value={visitForm.notes} onChange={(e) => setVisitForm({ ...visitForm, notes: e.target.value })} className={inputCls} />
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                <MapPin className="w-3.5 h-3.5 inline mr-1" />
                Log Site Visit
              </button>
            </form>
          )}
          <div className="space-y-1.5">
            {siteVisits.map((sv) => {
              const m = sv.measurements_json || sv.measurements || {};
              const power = m.electricalSpecs || (sv.electrical_available ? "Available" : "");
              const constr = sv.installation_constraints || sv.constraints || "";
              const vStat = m.visitStatus || "Completed";
              return (
                <div key={sv.id} className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 text-[12px] space-y-0.5">
                  <div className="font-semibold flex flex-wrap justify-between gap-2">
                    <span>{sv.visit_date} · {sv.site_address}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded border border-current/15">{vStat}</span>
                  </div>
                  <div className="opacity-70">{sv.notes} (Engineer: {sv.engineer_email})</div>
                  {(power || sv.civil_requirements || constr || sv.follow_up_actions) && (
                    <div className="text-[11px] opacity-65">
                      {[power && `Power: ${power}`, sv.civil_requirements && `Civil: ${sv.civil_requirements}`, constr && `Constraints: ${constr}`, sv.follow_up_actions && `Next: ${sv.follow_up_actions}`].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <UnifiedContactPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        theme={theme}
        mode="both"
        title={
          pickerTarget === "client"
            ? "Prefill Client from Directory / Google Contacts"
            : "Prefill Enquiry from Directory / Google Contacts"
        }
        onSelect={(c: PickedUnifiedContact) => {
          if (pickerTarget === "client") {
            setClientForm((prev) => ({
              ...prev,
              name: c.organization || c.displayName || prev.name,
              contact: c.phoneE164 || c.phone || c.displayName || prev.contact,
              email: c.email || prev.email,
            }));
          } else {
            setForm((prev) => ({
              ...prev,
              companyName: c.organization || c.displayName || prev.companyName,
              contactName: c.displayName || prev.contactName,
              email: c.email || prev.email,
              phone: c.phoneE164 || c.phone || prev.phone,
            }));
          }
        }}
      />
      {waLead && (
        <WhatsAppQuickShareModal
          isOpen={Boolean(waLead)}
          onClose={() => setWaLead(null)}
          theme={theme}
          docKind="general"
          refNumber={waLead.lead_no || "Enquiry"}
          fileName="enquiry_update.txt"
          defaultRecipientName={waLead.contact_name || waLead.company_name || ""}
          defaultPhone={waLead.phone || ""}
          defaultMessage={`Hello ${waLead.contact_name || waLead.company_name || ""}, following up on your enquiry (${waLead.lead_no}${waLead.product_interest ? ` - ${waLead.product_interest}` : ""}) from AVEN Industrial Automation.`}
          companyId={waLead.company_id || "primary"}
          contextTypeOverride="customer_followup"
          contextData={{
            refNumber: waLead.lead_no || undefined,
            customerName: waLead.contact_name || waLead.company_name || undefined,
            companyName: waLead.company_name || undefined,
            productName: waLead.product_interest || undefined,
          }}
        />
      )}
    </div>
  );
}
