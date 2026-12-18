"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  GitMerge,
  Globe,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES, AVEN_TYPOGRAPHY } from "../lib/design-system";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import AiAssistControl from "./AiAssistControl";
import {
  ALEADS_DEPARTMENTS,
  ALEADS_STAGES,
  ALEADS_VERIFICATION_STATUSES,
} from "../lib/aleads/types";
import type { User } from "../lib/types";

interface ALeadsLeadProfileDialogProps {
  leadId: string | null;
  theme: "dark" | "light";
  currentUser: User;
  canVerify: boolean;
  canAssign: boolean;
  canExport: boolean;
  onClose: () => void;
  onUpdated: () => void;
  onComposeMail?: (seed: { to: string; subject: string; bodyHtml: string; brand: "AVEN" | "EVORA" }) => void;
}

function getTabAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { ...(extra || {}) };
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      const tok = raw ? JSON.parse(raw)?.token : "";
      if (tok) h["x-tab-session"] = tok;
    } catch {}
  }
  return h;
}

export default function ALeadsLeadProfileDialog({
  leadId,
  theme,
  currentUser,
  canVerify,
  canAssign,
  canExport,
  onClose,
  onUpdated,
  onComposeMail,
}: ALeadsLeadProfileDialogProps) {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  const [noteInput, setNoteInput] = useState("");
  const [waDraftPhone, setWaDraftPhone] = useState("");
  const [waDraftText, setWaDraftText] = useState("");
  const [waDraftOpen, setWaDraftOpen] = useState(false);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [newCtType, setNewCtType] = useState<"phone" | "email">("phone");
  const [newCtDept, setNewCtDept] = useState<string>("Purchase");
  const [newCtPerson, setNewCtPerson] = useState("");
  const [newCtVal, setNewCtVal] = useState("");
  const [newCtStatus, setNewCtStatus] = useState<string>("Contact Confirmed");
  const [fuOpen, setFuOpen] = useState(false);
  const [fuDate, setFuDate] = useState("");
  const [fuPriority, setFuPriority] = useState("Medium");
  const [fuNotes, setFuNotes] = useState("");

  const loadDetail = useCallback(async () => {
    if (!leadId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/aleads/leads?leadId=${encodeURIComponent(leadId)}`, {
        cache: "no-store",
        headers: getTabAuthHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || "Unable to open business profile.");
        onClose();
        return;
      }
      setDetail(json);
      setNoteInput(json.lead?.notes || "");
    } catch {
      notify.error("Network error loading business profile.");
    } finally {
      setLoading(false);
    }
  }, [leadId, onClose]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    if (!leadId || typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onBackLayer = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("aven:back-layer", onBackLayer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("aven:back-layer", onBackLayer);
    };
  }, [leadId, onClose]);

  if (!leadId) return null;

  const lead = detail?.lead;
  const contacts: any[] = detail?.contacts || [];
  const evidence: any[] = detail?.evidence || [];
  const activities: any[] = detail?.activities || [];
  const followups: any[] = detail?.followups || [];
  const dups: any[] = detail?.duplicateCandidates || [];

  const postLeadAction = async (payload: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/aleads/leads", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error || "Operation failed.");
        return null;
      }
      if (okMsg) notify.success(okMsg);
      await loadDetail();
      onUpdated();
      return j;
    } finally {
      setBusy(false);
    }
  };

  const handleOpenWhatsAppDraft = (phone: string) => {
    if (!lead) return;
    setWaDraftPhone(phone);
    setWaDraftText(
      lead.brand === "AVEN"
        ? `Hello ${lead.canonical_name} team, greetings from AVEN Industrial Automation (https://avenautomation.in) regarding industrial gate, rolling shutter & entrance automation solutions for ${lead.industrial_area || lead.city || "your plant"}. Let us know if you would like a brochure or technical visit.`
        : `Hello ${lead.canonical_name} team, greetings from EVORA Industrial Solutions (https://www.evorasolutions.in/) regarding warehouse pallet racking, storage systems & conveyors for ${lead.industrial_area || lead.city || "your facility"}. Happy to assist with layout planning.`
    );
    setWaDraftOpen(true);
  };

  const handleLaunchWhatsApp = async () => {
    if (!lead) return;
    setBusy(true);
    try {
      const res = await fetch("/api/aleads/campaigns", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "build_whatsapp_draft", phone: waDraftPhone, text: waDraftText }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error || "Invalid WhatsApp number.");
        return;
      }
      window.open(j.waLink, "_blank", "noopener,noreferrer");
      notify.info("WhatsApp draft opened. Please review & press Send inside WhatsApp.");
    } finally {
      setBusy(false);
    }
  };

  const handleConvertAven = async () => {
    if (!lead) return;
    if (lead.brand !== "AVEN") {
      notify.error("EVORA leads stay strictly inside aLeads and cannot be converted into AVEN ERP records.");
      return;
    }
    if (!window.confirm(`Convert AVEN lead '${lead.canonical_name}' into an AVEN ERP Client & CRM Enquiry? Duplicate customers are automatically prevented.`)) {
      return;
    }
    await postLeadAction({ action: "convert_to_aven_erp", leadId: lead.id, confirm: true }, "AVEN Lead linked to ERP Client & CRM.");
  };

  return (
    <div
      data-testid="aleads-profile-dialog"
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/45 backdrop-blur-sm md:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`${AVEN_SURFACES.elevated} w-full md:max-w-4xl max-h-[92dvh] flex flex-col rounded-t-[22px] md:rounded-[18px] overflow-hidden text-[#09090B] dark:text-[#FAFAFA]`}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-black/[0.08] dark:border-white/[0.1]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[10px] border border-black/10 dark:border-white/15 flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.07] shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className={`${AVEN_TYPOGRAPHY.dialogTitle} truncate`}>
                  {lead?.canonical_name || "Loading Business Profile..."}
                </h2>
                {lead && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border border-current/20">
                    {lead.brand}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#525252] dark:text-[#A1A1AA] truncate">
                {[lead?.branch_name, lead?.industrial_area, lead?.city, lead?.state].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-[8px] border border-black/10 dark:border-white/15 inline-flex items-center justify-center cursor-pointer"
            aria-label="Close business profile"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loading || !lead ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#525252]">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading business intelligence...
            </div>
          ) : (
            <>
              {/* Quick Contextual Actions */}
              <div className="flex flex-wrap items-center gap-2">
                {contacts.find((c) => c.contact_type === "phone" && !c.suppressed) && (
                  <>
                    <a
                      href={`tel:${contacts.find((c) => c.contact_type === "phone" && !c.suppressed).contact_value}`}
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      <Phone className="w-3.5 h-3.5" /> Call
                    </a>
                    <button
                      type="button"
                      onClick={() =>
                        handleOpenWhatsAppDraft(
                          contacts.find((c) => c.contact_type === "phone" && !c.suppressed).contact_value
                        )
                      }
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      <WhatsAppIcon className="w-3.5 h-3.5" /> WhatsApp Draft
                    </button>
                  </>
                )}
                {contacts.find((c) => c.contact_type === "email" && !c.suppressed) && (
                  <button
                    type="button"
                    onClick={() => {
                      const em = contacts.find((c) => c.contact_type === "email" && !c.suppressed).contact_value;
                      if (lead.brand === "EVORA") {
                        notify.info("EVORA official mailbox sending requires separate EVORA configuration; preparing draft.");
                      }
                      onComposeMail?.({
                        to: em,
                        subject: `${lead.brand} Industrial Solutions for ${lead.canonical_name}`,
                        bodyHtml: `<p>Dear ${lead.canonical_name} team,</p>`,
                        brand: lead.brand,
                      });
                    }}
                    className={AVEN_SURFACES.neutralBtn}
                  >
                    <Mail className="w-3.5 h-3.5" /> Compose aMail
                  </button>
                )}
                {lead.official_website && (
                  <a
                    href={/^https?:\/\//i.test(lead.official_website) ? lead.official_website : `https://${lead.official_website}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={AVEN_SURFACES.neutralBtn}
                  >
                    <Globe className="w-3.5 h-3.5" /> Website
                  </a>
                )}
                {lead.official_website && canVerify && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const res = await postLeadAction({ action: "enrich_website", leadId: lead.id, websiteUrl: lead.official_website });
                      if (res) {
                        notify.success(
                          `Website check: found ${res.phonesFound ?? 0} phone(s) and ${res.emailsFound ?? 0} email(s) (${res.addedPhones ?? 0} new phones, ${res.addedEmails ?? 0} new emails saved).`
                        );
                      }
                    }}
                    className={AVEN_SURFACES.neutralBtn}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} /> Check Official Website Contacts
                  </button>
                )}
                <button type="button" onClick={() => setFuOpen((v) => !v)} className={AVEN_SURFACES.neutralBtn}>
                  <CalendarClock className="w-3.5 h-3.5" /> Schedule Follow-up
                </button>
                {canExport && (
                  <a
                    href={`/api/aleads/export?brand=${encodeURIComponent(lead.brand)}&leadIds=${encodeURIComponent(lead.id)}&format=xlsx`}
                    className={AVEN_SURFACES.neutralBtn}
                  >
                    Export XLSX
                  </a>
                )}
                {lead.brand === "AVEN" ? (
                  <button
                    type="button"
                    disabled={busy || Boolean(lead.converted_client_id)}
                    onClick={() => void handleConvertAven()}
                    className={AVEN_SURFACES.primaryBtn}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    {lead.converted_client_id ? "Linked to AVEN ERP" : "Convert AVEN Lead → ERP"}
                  </button>
                ) : (
                  <span className="text-[11px] px-2.5 py-1.5 rounded-[8px] border border-black/10 dark:border-white/10 text-[#525252] dark:text-[#B5B5B5]">
                    EVORA Isolated (No AVEN ERP Sync)
                  </span>
                )}
              </div>

              {/* WhatsApp Interactive Draft Drawer */}
              {waDraftOpen && (
                <div className={`${AVEN_SURFACES.subTile} p-3 space-y-2.5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold flex items-center gap-1.5">
                      <WhatsAppIcon className="w-3.5 h-3.5" /> {lead.brand} WhatsApp Draft ({waDraftPhone})
                    </span>
                    <div className="flex items-center gap-2">
                      <AiAssistControl
                        theme={theme}
                        contextType="whatsapp_marketing"
                        draftText={waDraftText}
                        contextData={{ companyName: lead.canonical_name, productName: lead.brand === "AVEN" ? "Motorized Gates & Doors" : "Pallet Racks & Conveyors" }}
                        onApply={(txt) => setWaDraftText(txt)}
                      />
                      <button type="button" onClick={() => setWaDraftOpen(false)} className="text-xs opacity-60 cursor-pointer">
                        Close
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={waDraftText}
                    onChange={(e) => setWaDraftText(e.target.value)}
                    className="w-full rounded-[10px] border border-black/10 dark:border-white/15 bg-white/80 dark:bg-black/40 p-2.5 text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#525252] dark:text-[#A1A1AA]">
                      Opening WhatsApp does NOT mark sent. Press Send manually inside WhatsApp.
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(waDraftText);
                          notify.success("Draft copied.");
                        }}
                        className={AVEN_SURFACES.neutralBtn}
                      >
                        Copy Draft
                      </button>
                      <button type="button" disabled={busy} onClick={() => void handleLaunchWhatsApp()} className={AVEN_SURFACES.primaryBtn}>
                        Open WhatsApp Draft
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Follow-up Creator */}
              {fuOpen && (
                <div className={`${AVEN_SURFACES.subTile} p-3 space-y-2.5`}>
                  <div className="text-xs font-semibold">Schedule Follow-up Reminder ({lead.brand})</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="datetime-local"
                      value={fuDate}
                      onChange={(e) => setFuDate(e.target.value)}
                      className={AVEN_SURFACES.input}
                    />
                    <select value={fuPriority} onChange={(e) => setFuPriority(e.target.value)} className={AVEN_SURFACES.select}>
                      <option value="High">High Priority</option>
                      <option value="Medium">Medium Priority</option>
                      <option value="Low">Low Priority</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Follow-up objective..."
                      value={fuNotes}
                      onChange={(e) => setFuNotes(e.target.value)}
                      className={AVEN_SURFACES.input}
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setFuOpen(false)} className={AVEN_SURFACES.neutralBtn}>Cancel</button>
                    <button
                      type="button"
                      disabled={!fuDate || busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const r = await fetch("/api/aleads/campaigns", {
                            method: "POST",
                            headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                            body: JSON.stringify({
                              action: "create_followup",
                              leadId: lead.id,
                              brand: lead.brand,
                              dueAt: new Date(fuDate).toISOString(),
                              priority: fuPriority,
                              notes: fuNotes,
                            }),
                          });
                          if (r.ok) {
                            notify.success("Follow-up scheduled & notification created.");
                            setFuOpen(false);
                            await loadDetail();
                            onUpdated();
                          } else {
                            const j = await r.json().catch(() => ({}));
                            notify.error(j.error || "Could not schedule follow-up.");
                          }
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className={AVEN_SURFACES.primaryBtn}
                    >
                      Save Follow-up
                    </button>
                  </div>
                </div>
              )}

              {/* Identity, Confidence & Stage */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className={`${AVEN_SURFACES.subTile} p-3.5 space-y-2 text-xs`}>
                  <div className="font-semibold">Company &amp; Plant Identity</div>
                  <div className="grid grid-cols-2 gap-y-1.5 text-[11.5px]">
                    <span className="text-[#525252] dark:text-[#A1A1AA]">Industry:</span>
                    <span>{lead.industry || "Not specified"}</span>
                    <span className="text-[#525252] dark:text-[#A1A1AA]">Address:</span>
                    <span>{lead.full_address || "Unavailable"}</span>
                    <span className="text-[#525252] dark:text-[#A1A1AA]">Data Confidence:</span>
                    <span>{lead.data_confidence}/100</span>
                    <span className="text-[#525252] dark:text-[#A1A1AA]">Relevance Heuristic:</span>
                    <span>{lead.sales_potential_score}/100 — {lead.sales_potential_reason}</span>
                  </div>
                </div>

                <div className={`${AVEN_SURFACES.subTile} p-3.5 space-y-2.5 text-xs`}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">Lead Stage &amp; Brand Notes ({lead.brand})</span>
                    <select
                      value={lead.lead_stage}
                      disabled={busy}
                      onChange={(e) => void postLeadAction({ action: "update_stage", leadId: lead.id, leadStage: e.target.value }, "Lead stage updated.")}
                      className="h-[30px] rounded-[8px] border border-black/15 dark:border-white/15 bg-white/80 dark:bg-black/40 px-2 text-xs"
                    >
                      {ALEADS_STAGES.map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder={`Notes isolated to ${lead.brand} team...`}
                    className="w-full rounded-[8px] border border-black/10 dark:border-white/15 bg-white/80 dark:bg-black/40 p-2 text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy || !noteInput.trim()}
                    onClick={() => void postLeadAction({ action: "add_note", leadId: lead.id, note: noteInput }, "Note saved.")}
                    className={AVEN_SURFACES.neutralBtn}
                  >
                    Save Brand Note
                  </button>
                </div>
              </div>

              {/* Duplicate Candidates Warning */}
              {dups.length > 0 && (
                <div className={`${AVEN_SURFACES.subTile} p-3 space-y-2 border-amber-500/35`}>
                  <div className="text-xs font-semibold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                    <GitMerge className="w-4 h-4" /> Possible Duplicate / Other Plant Locations ({dups.length})
                  </div>
                  {dups.map((d) => (
                    <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] p-2 rounded-[8px] bg-black/[0.03] dark:bg-white/[0.04]">
                      <div>
                        <div className="font-medium">{d.other_company_name} — {d.other_branch_name}</div>
                        <div className="text-[#525252] dark:text-[#A1A1AA]">{d.match_reason}</div>
                      </div>
                      {canVerify && (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void postLeadAction({ action: "dismiss_duplicate", candidateId: d.id }, "Kept as separate plant.")}
                            className={AVEN_SURFACES.neutralBtn}
                          >
                            Keep Separate Plant
                          </button>
                          <button
                            type="button"
                            onClick={() => void postLeadAction({ action: "merge_duplicate", candidateId: d.id }, "Merged contact evidence.")}
                            className={AVEN_SURFACES.primaryBtn}
                          >
                            Merge Contacts
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Multi-Department Business Contacts */}
              <div className={`${AVEN_SURFACES.subTile} p-3.5 space-y-3`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Business Contacts by Department ({contacts.length})</span>
                  {canVerify && (
                    <button type="button" onClick={() => setAddContactOpen((v) => !v)} className={AVEN_SURFACES.neutralBtn}>
                      <Plus className="w-3.5 h-3.5" /> Add / Verify Contact
                    </button>
                  )}
                </div>

                {addContactOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
                    <select value={newCtType} onChange={(e) => setNewCtType(e.target.value as any)} className={AVEN_SURFACES.select}>
                      <option value="phone">Phone</option>
                      <option value="email">Email</option>
                    </select>
                    <select value={newCtDept} onChange={(e) => setNewCtDept(e.target.value)} className={AVEN_SURFACES.select}>
                      {ALEADS_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                    <input type="text" placeholder="Person name" value={newCtPerson} onChange={(e) => setNewCtPerson(e.target.value)} className={AVEN_SURFACES.input} />
                    <input type="text" placeholder={newCtType === "phone" ? "+91..." : "dept@company.in"} value={newCtVal} onChange={(e) => setNewCtVal(e.target.value)} className={AVEN_SURFACES.input} />
                    <select value={newCtStatus} onChange={(e) => setNewCtStatus(e.target.value)} className={AVEN_SURFACES.select}>
                      {ALEADS_VERIFICATION_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <button
                      type="button"
                      disabled={busy || !newCtVal.trim()}
                      onClick={async () => {
                        const res = await postLeadAction({
                          action: "verify_or_add_contact",
                          leadId: lead.id,
                          contactType: newCtType,
                          department: newCtDept,
                          contactPerson: newCtPerson,
                          contactValue: newCtVal,
                          verificationStatus: newCtStatus,
                        }, "Contact saved with manual verification protection.");
                        if (res) {
                          setNewCtVal("");
                          setNewCtPerson("");
                          setAddContactOpen(false);
                        }
                      }}
                      className={AVEN_SURFACES.primaryBtn}
                    >
                      Save
                    </button>
                  </div>
                )}

                {contacts.length === 0 ? (
                  <p className="text-xs text-[#525252] dark:text-[#A1A1AA]">
                    No phone numbers or emails listed yet by public sources. Use Official Website Check or Add Contact above.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {contacts.map((ct) => (
                      <div key={ct.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-[10px] border border-black/[0.06] dark:border-white/[0.08] text-xs">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold font-mono">{ct.contact_value}</span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-black/[0.05] dark:bg-white/[0.08]">{ct.department}</span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] border border-current/20">{ct.verification_status}</span>
                            {ct.marketing_eligible ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                {ct.contact_type === "phone" ? `WA Consent: ${ct.whatsapp_consent || "opted_in"}` : `Email Consent: ${ct.email_consent || "opted_in"}`}
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-500/15 text-[#525252] dark:text-[#A1A1AA]">
                                Listed Publicly (Consent Required)
                              </span>
                            )}
                            {ct.suppressed && <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-500/15 text-rose-600 dark:text-rose-400">Suppressed</span>}
                            {ct.is_restricted_source && <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300">Google Attribution Restricted</span>}
                          </div>
                          <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                            Source: {ct.source_name || "Unknown"} {ct.contact_person ? `· ${ct.contact_person}` : ""} {ct.consent_basis ? `· ${ct.consent_basis}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {canVerify && !ct.suppressed && (ct.contact_type === "phone" || ct.contact_type === "email") && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                const ch = ct.contact_type === "phone" ? "whatsapp" : "email";
                                const curStatus = ch === "whatsapp" ? ct.whatsapp_consent : ct.email_consent;
                                const nextStatus = curStatus === "opted_in" || curStatus === "customer_consent" ? "unknown" : "opted_in";
                                void postLeadAction(
                                  {
                                    action: "update_contact_consent",
                                    leadId: lead.id,
                                    contactId: ct.id,
                                    channel: ch,
                                    consentStatus: nextStatus,
                                  },
                                  nextStatus === "opted_in" ? `Recorded ${ch} marketing consent.` : `Cleared ${ch} consent.`
                                );
                              }}
                              className={AVEN_SURFACES.neutralBtn}
                            >
                              {((ct.contact_type === "phone" ? ct.whatsapp_consent : ct.email_consent) === "opted_in" ||
                              (ct.contact_type === "phone" ? ct.whatsapp_consent : ct.email_consent) === "customer_consent")
                                ? "Revoke Consent"
                                : "Grant Consent"}
                            </button>
                          )}
                          {ct.contact_type === "phone" && !ct.suppressed && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button type="button" onClick={() => handleOpenWhatsAppDraft(ct.contact_value)} className={AVEN_SURFACES.neutralBtn}>
                                  <WhatsAppIcon className="w-3.5 h-3.5" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>Open WhatsApp Draft</TooltipContent>
                            </Tooltip>
                          )}
                          {!ct.suppressed && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void postLeadAction({ action: "suppress_contact", leadId: lead.id, normalizedValue: ct.normalized_value, channel: ct.contact_type === "phone" ? "whatsapp" : "email" }, "Contact suppressed / opted out permanently.")}
                                  className={AVEN_SURFACES.neutralBtn}
                                >
                                  <ShieldAlert className="w-3.5 h-3.5" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>Opt-Out / Suppress Contact</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Provenance Evidence & Timeline */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className={`${AVEN_SURFACES.subTile} p-3.5 space-y-2 text-xs`}>
                  <div className="font-semibold">Source Evidence ({evidence.length})</div>
                  {evidence.map((ev) => (
                    <div key={ev.id} className="text-[11px] border-b border-black/[0.05] dark:border-white/[0.06] pb-1.5 last:border-b-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{ev.provider_key}</span>
                        {ev.evidence_url && (
                          <a href={ev.evidence_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
                            View <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <div className="text-[#525252] dark:text-[#A1A1AA]">{ev.license_note}</div>
                    </div>
                  ))}
                </div>
                <div className={`${AVEN_SURFACES.subTile} p-3.5 space-y-2 text-xs`}>
                  <div className="font-semibold">Activity Timeline ({activities.length})</div>
                  {activities.slice(0, 8).map((a) => (
                    <div key={a.id} className="text-[11px] border-b border-black/[0.05] dark:border-white/[0.06] pb-1.5 last:border-b-0">
                      <div className="font-medium">{a.summary}</div>
                      <div className="text-[#525252] dark:text-[#A1A1AA]">
                        {a.actor_name || "System"} · {new Date(a.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
