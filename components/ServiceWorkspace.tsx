"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CalendarCheck2, Cpu, Loader2, MessageSquare, Plus, RefreshCw, ShieldAlert, UsersRound, Wrench } from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import WhatsAppQuickShareModal from "./WhatsAppQuickShareModal";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import ContextualReportMenu from "./ContextualReportMenu";

interface ServiceWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
}

export default function ServiceWorkspace({ theme }: ServiceWorkspaceProps) {
  const isDark = theme === "dark";
  const [tab, setTab] = useState<"tickets" | "equipment" | "amc">("tickets");
  const [loading, setLoading] = useState(true);
  const [equipment, setEquipment] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  const [amcs, setAmcs] = useState<any[]>([]);

  const [tktForm, setTktForm] = useState({ clientName: "", equipmentId: "", subject: "", priority: "Medium", isWarrantyCovered: false, chargeableAmount: "" });
  const [qrLookupToken, setQrLookupToken] = useState("");
  const [qrLookupRes, setQrLookupRes] = useState<any>(null);
  const [eqForm, setEqForm] = useState({ serialNo: "", equipmentName: "", clientName: "", warrantyEnd: "" });
  const [amcForm, setAmcForm] = useState({ clientName: "", equipmentId: "", endDate: "", contractValue: "" });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [waTicket, setWaTicket] = useState<any>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/service", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setEquipment(d.equipment || []);
        setTickets(d.tickets || []);
        setAmcs(d.amcs || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const surfaceCls = `rounded-[8px] border p-3 space-y-2.5 ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  return (
    <div className="p-2.5 sm:p-4 max-w-7xl mx-auto w-full min-w-0 overflow-x-hidden space-y-2.5">
      <div className={`${surfaceCls} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 space-y-0`}>
        <div>
          <div className="flex items-center gap-2">
            <Wrench className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              aService — Installed Equipment, Warranty, Tickets & AMC
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Track serialized machines, automatic warranty coverage checks, field service visits, and recurring AMC contracts.
          </p>
        </div>
        <div className="flex items-center gap-1.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={loadData}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 h-8 px-3 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
              isDark ? "border-[#373F48] hover:bg-[#232A31]" : "border-[#AAB1BA] hover:bg-[#F4F6F8]"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <ContextualReportMenu
            reportType="service_amc_register"
            isDark={isDark}
            testId="aservice-report-menu"
            label="Service & AMC report actions"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {(
          [
            { id: "tickets", label: `Service Tickets (${tickets.length})` },
            { id: "equipment", label: `Installed Equipment (${equipment.length})` },
            { id: "amc", label: `AMC Contracts (${amcs.length})` },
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

      {loading && tickets.length === 0 && equipment.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading service records...
        </div>
      ) : tab === "tickets" ? (
        <div className={surfaceCls}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/service", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "create_ticket", ...tktForm, chargeableAmount: Number(tktForm.chargeableAmount || 0) }),
              });
              const d = await res.json().catch(() => ({}));
              if (res.ok) {
                toast.success(`Ticket ${d.ticket?.ticket_no || ""} logged.`);
                setTktForm({ clientName: "", equipmentId: "", subject: "", priority: "Medium", isWarrantyCovered: false, chargeableAmount: "" });
                await loadData();
              } else {
                toast.error(d.error || "Failed to log ticket.");
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2"
          >
            <input required placeholder="Customer Name" value={tktForm.clientName} onChange={(e) => setTktForm({ ...tktForm, clientName: e.target.value })} className={inputCls} />
            <select value={tktForm.equipmentId} onChange={(e) => setTktForm({ ...tktForm, equipmentId: e.target.value })} className={inputCls}>
              <option value="">Equipment (warranty auto-check)...</option>
              {equipment.map((eq) => <option key={eq.id} value={eq.id}>{eq.serial_no} — {eq.equipment_name}</option>)}
            </select>
            <input required placeholder="Issue / Breakdown Summary" value={tktForm.subject} onChange={(e) => setTktForm({ ...tktForm, subject: e.target.value })} className={inputCls} />
            <input type="number" step="0.01" placeholder="Chargeable Amt ₹ (0 if warranty)" disabled={tktForm.isWarrantyCovered} value={tktForm.isWarrantyCovered ? "0" : tktForm.chargeableAmount} onChange={(e) => setTktForm({ ...tktForm, chargeableAmount: e.target.value })} className={inputCls} />
            <select value={tktForm.priority} onChange={(e) => setTktForm({ ...tktForm, priority: e.target.value })} className={inputCls}>
              <option value="Low">Low</option>
              <option value="Medium">Medium</option>
              <option value="High">High</option>
              <option value="Critical">Critical</option>
            </select>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                title="Pick customer contact from Unified Directory or Google Contacts"
                aria-label="Pick contact for ticket"
                onClick={() => setPickerOpen(true)}
                className={`h-8 px-2.5 rounded-[8px] border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                }`}
              >
                <UsersRound className="w-3.5 h-3.5" />
              </button>
              <button type="submit" className={`flex-1 inline-flex items-center justify-center gap-1 whitespace-nowrap h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Open Ticket</span>
              </button>
            </div>
          </form>
          <div className="space-y-2">
            {tickets.map((t) => (
              <div key={t.id} className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <div>
                  <span className="font-mono text-[11px] opacity-65 mr-2">{t.ticket_no}</span>
                  <span className="font-semibold">{t.subject}</span> · {t.client_name}
                  <span className="ml-2 text-[11px] opacity-70">{t.is_warranty_covered ? "In Warranty" : Number(t.chargeable_amount || 0) > 0 ? `Chargeable ₹${Number(t.chargeable_amount).toLocaleString("en-IN")}` : "Chargeable"}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Share ticket update via WhatsApp"
                        onClick={() => setWaTicket(t)}
                        className={`h-8 w-8 rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${
                          isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                        }`}
                      >
                        <WhatsAppIcon className="w-3.5 h-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>WhatsApp Service Update (with aWrite AI)</TooltipContent>
                  </Tooltip>
                  <select
                    value={t.status}
                  onChange={async (e) => {
                    await fetch("/api/service", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "update_ticket", id: t.id, status: e.target.value }),
                    });
                    await loadData();
                  }}
                  className={`${inputCls} h-7 text-[11px]`}
                >
                  <option value="Open">Open</option>
                  <option value="Assigned">Assigned</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Resolved">Resolved</option>
                  <option value="Closed">Closed</option>
                </select>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === "equipment" ? (
        <div className={surfaceCls}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/service", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "register_equipment", ...eqForm }),
              });
              if (res.ok) {
                toast.success("Equipment registered.");
                setEqForm({ serialNo: "", equipmentName: "", clientName: "", warrantyEnd: "" });
                await loadData();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2"
          >
            <input required placeholder="Serial No *" value={eqForm.serialNo} onChange={(e) => setEqForm({ ...eqForm, serialNo: e.target.value })} className={inputCls} />
            <input required placeholder="Machine / Model Name *" value={eqForm.equipmentName} onChange={(e) => setEqForm({ ...eqForm, equipmentName: e.target.value })} className={inputCls} />
            <input placeholder="Customer Name" value={eqForm.clientName} onChange={(e) => setEqForm({ ...eqForm, clientName: e.target.value })} className={inputCls} />
            <input type="date" title="Warranty End Date" value={eqForm.warrantyEnd} onChange={(e) => setEqForm({ ...eqForm, warrantyEnd: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <Cpu className="w-3.5 h-3.5 inline mr-1" />
              Register
            </button>
          </form>
          {equipment.map((eq) => (
            <div key={eq.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
              <span><strong>{eq.serial_no}</strong> · {eq.equipment_name} ({eq.client_name})</span>
              <span>Warranty till {eq.warranty_end || "-"}</span>
            </div>
          ))}
          <div className="pt-2 border-t border-current/10 flex flex-wrap gap-2 items-center">
            <input placeholder="Scan / Enter Serial No or QR Token..." value={qrLookupToken} onChange={(e) => setQrLookupToken(e.target.value)} className={`${inputCls} w-64`} />
            <button
              type="button"
              onClick={async () => {
                if (!qrLookupToken.trim()) return;
                const tok = qrLookupToken.trim().replace(/^AVEN360:SERIAL:/, "");
                const r = await fetch(`/api/serials?${tok.startsWith("qr_") ? `qrToken=${encodeURIComponent(tok)}` : `serialNo=${encodeURIComponent(tok)}`}`, { cache: "no-store" });
                if (r.ok) setQrLookupRes(await r.json());
                else toast.error("Serial / QR record not found.");
              }}
              className="h-8 px-3 rounded-[8px] border border-current/20 text-[12px] font-medium cursor-pointer"
            >
              Verify Serial / QR
            </button>
            {qrLookupRes?.serial && (
              <span className="text-[11.5px] opacity-80">
                Verified: <strong>{qrLookupRes.serial.serial_no}</strong> · {qrLookupRes.serial.item_name}
                {qrLookupRes.serial.order_no ? ` · Order: ${qrLookupRes.serial.order_no}` : ""}
                {qrLookupRes.serial.warranty_end ? ` · Warranty till ${qrLookupRes.serial.warranty_end}` : ""}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className={surfaceCls}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/service", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "create_amc", ...amcForm, contractValue: Number(amcForm.contractValue || 0) }),
              });
              if (res.ok) {
                toast.success("AMC Contract activated.");
                setAmcForm({ clientName: "", equipmentId: "", endDate: "", contractValue: "" });
                await loadData();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2"
          >
            <input required placeholder="Customer Name" value={amcForm.clientName} onChange={(e) => setAmcForm({ ...amcForm, clientName: e.target.value })} className={inputCls} />
            <select value={amcForm.equipmentId} onChange={(e) => setAmcForm({ ...amcForm, equipmentId: e.target.value })} className={inputCls}>
              <option value="">Covered Equipment...</option>
              {equipment.map((eq) => <option key={eq.id} value={eq.id}>{eq.serial_no}</option>)}
            </select>
            <input type="date" title="AMC End Date" value={amcForm.endDate} onChange={(e) => setAmcForm({ ...amcForm, endDate: e.target.value })} className={inputCls} />
            <input type="number" placeholder="Contract Value ₹" value={amcForm.contractValue} onChange={(e) => setAmcForm({ ...amcForm, contractValue: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <CalendarCheck2 className="w-3.5 h-3.5 inline mr-1" />
              Add AMC
            </button>
          </form>
          {amcs.map((a) => (
            <div key={a.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
              <span><strong>{a.amc_no}</strong> · {a.client_name} ({a.visit_frequency})</span>
              <span>Ends {a.end_date || "-"} · ₹{Number(a.contract_value || 0).toFixed(0)}</span>
            </div>
          ))}
        </div>
      )}
      <UnifiedContactPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        theme={theme}
        mode="both"
        title="Select Customer / Contact for Service Ticket"
        onSelect={(c: PickedUnifiedContact) => {
          setTktForm((prev) => ({
            ...prev,
            clientName: c.organization || c.displayName || prev.clientName,
          }));
        }}
      />
      {waTicket && (
        <WhatsAppQuickShareModal
          isOpen={Boolean(waTicket)}
          onClose={() => setWaTicket(null)}
          theme={theme}
          docKind="general"
          refNumber={waTicket.ticket_no || "Ticket"}
          fileName="service_update.txt"
          defaultRecipientName={waTicket.client_name || ""}
          defaultMessage={`Hello ${waTicket.client_name || ""}, update on your Service Ticket ${waTicket.ticket_no} (${waTicket.subject}): Current Status is ${waTicket.status}.`}
          companyId={waTicket.company_id || "primary"}
          contextTypeOverride="customer_followup"
          contextData={{
            refNumber: waTicket.ticket_no || undefined,
            customerName: waTicket.client_name || undefined,
            productName: waTicket.subject || undefined,
          }}
        />
      )}
    </div>
  );
}
