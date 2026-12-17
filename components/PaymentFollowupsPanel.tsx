"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES } from "../lib/design-system";
import { formatINR } from "../lib/format";

interface PaymentFollowupsPanelProps {
  theme: "dark" | "light";
  orders: any[];
  onRecordPayment?: (orderId: string) => void;
  onOpenOrder?: (orderId: string) => void;
  onOpenWhatsApp?: (order: any) => void;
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

export default function PaymentFollowupsPanel({
  theme,
  orders,
  onRecordPayment,
  onOpenOrder,
  onOpenWhatsApp,
}: PaymentFollowupsPanelProps) {
  const isDark = theme === "dark";
  const [filter, setFilter] = useState<string>("all");
  const [items, setItems] = useState<any[]>([]);
  const [counts, setCounts] = useState({ due_today: 0, upcoming: 0, overdue: 0, rescheduled: 0, completed: 0 });
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [newOrderId, setNewOrderId] = useState("");
  const [newDate, setNewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newNotes, setNewNotes] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadFollowups = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/finance/followups?filter=${encodeURIComponent(filter)}`, {
        cache: "no-store",
        headers: getTabHeaders(),
      });
      if (res.ok) {
        const j = await res.json();
        setItems(Array.isArray(j.items) ? j.items : []);
        if (j.counts) setCounts(j.counts);
      }
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadFollowups();
  }, [loadFollowups]);

  const handleScheduleNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrderId) return;
    const res = await fetch("/api/finance/followups", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ order_id: newOrderId, next_followup_date: newDate, notes: newNotes }),
    });
    if (res.ok) {
      notify.success("Payment follow-up scheduled.");
      setShowNew(false);
      setNewNotes("");
      await loadFollowups();
    } else {
      const j = await res.json().catch(() => ({}));
      notify.error(j.error || "Failed to create follow-up.");
    }
  };

  const handleTriggerReminders = async () => {
    const res = await fetch("/api/finance/followups", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ action: "trigger_due_reminders" }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      notify.success(`Triggered ${j.triggered || 0} due internal reminder(s).`);
    } else {
      notify.error(j.error || "Could not process due reminders.");
    }
  };

  const handleRescheduleOrLog = async (item: any, action: "reschedule" | "record_response" | "complete") => {
    if (action === "complete") {
      setBusyId(item.id);
      try {
        const r = await fetch("/api/finance/followups", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getTabHeaders() },
          body: JSON.stringify({ action: "complete", followup_id: item.id }),
        });
        if (r.ok) {
          notify.success("Follow-up marked Completed.");
          await loadFollowups();
        }
      } finally {
        setBusyId(null);
      }
      return;
    }

    const nextDt = window.prompt("Next follow-up / customer commitment date (YYYY-MM-DD):", String(item.next_followup_date || new Date().toISOString().slice(0, 10)).slice(0, 10));
    if (!nextDt) return;
    const responseNote = window.prompt("Customer response / follow-up notes:", item.notes || "");
    setBusyId(item.id);
    try {
      const r = await fetch("/api/finance/followups", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          action,
          followup_id: item.id,
          next_followup_date: nextDt,
          promised_date: action === "record_response" ? nextDt : undefined,
          customer_response: responseNote || "",
          notes: responseNote || "",
        }),
      });
      if (r.ok) {
        notify.success(action === "reschedule" ? "Follow-up rescheduled." : "Customer commitment recorded.");
        await loadFollowups();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSendZohoEmail = async (item: any) => {
    setBusyId(item.id);
    try {
      const res = await fetch("/api/finance/followups", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({ action: "send_zoho_reminder", followup_id: item.id, to_email: item.client_email }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        notify.success(`Payment reminder sent via Zoho Mail to ${j.sentTo}.`);
        await loadFollowups();
      } else {
        notify.error(j.error || "Could not send Zoho Mail reminder.");
      }
    } finally {
      setBusyId(null);
    }
  };

  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const cardCls = AVEN_SURFACES.card;

  return (
    <div data-testid="payment-followups-panel" className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold">Payment Follow-ups &amp; Collection Reminders</h3>
          <p className={`text-[11px] ${mutedCls}`}>
            Track customer commitments, overdue days, internal alerts, Zoho Mail &amp; WhatsApp reminders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void handleTriggerReminders()} className={AVEN_SURFACES.neutralBtn}>
            <Bell className="w-3.5 h-3.5" /> Sync Due Alerts
          </button>
          <button type="button" onClick={() => void loadFollowups()} className={AVEN_SURFACES.neutralBtn}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button type="button" onClick={() => setShowNew((v) => !v)} className={AVEN_SURFACES.primaryBtn}>
            <Plus className="w-3.5 h-3.5" /> Schedule Follow-up
          </button>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: "all", label: "All Active" },
            { id: "due_today", label: `Due Today (${counts.due_today})` },
            { id: "overdue", label: `Overdue (${counts.overdue})` },
            { id: "upcoming", label: `Upcoming (${counts.upcoming})` },
            { id: "rescheduled", label: `Rescheduled (${counts.rescheduled})` },
            { id: "completed", label: `Completed (${counts.completed})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3 py-1 rounded-full border text-[11px] font-medium cursor-pointer ${
              filter === tab.id
                ? isDark
                  ? "bg-white text-[#080808] border-white"
                  : "bg-[#080808] text-white border-[#080808]"
                : "border-current/15 opacity-75"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {showNew && (
        <form onSubmit={handleScheduleNew} className={`${cardCls} p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end`}>
          <div className="sm:col-span-2">
            <label className={`block text-[11px] mb-1 ${mutedCls}`}>Customer Order</label>
            <select value={newOrderId} onChange={(e) => setNewOrderId(e.target.value)} className={AVEN_SURFACES.select} required>
              <option value="">Select Order with Outstanding Balance...</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id} className={isDark ? "bg-[#121216]" : "bg-white"}>
                  {o.order_no} — {o.client_name} (Bal: {formatINR(o.outstanding_amount || 0)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={`block text-[11px] mb-1 ${mutedCls}`}>Next Follow-up Date</label>
            <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className={AVEN_SURFACES.input} required />
          </div>
          <button type="submit" className={AVEN_SURFACES.primaryBtn}>Save Follow-up</button>
          <div className="sm:col-span-4">
            <input type="text" value={newNotes} onChange={(e) => setNewNotes(e.target.value)} placeholder="Notes / milestone details (optional)" className={AVEN_SURFACES.input} />
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-8 text-center opacity-60">Loading payment follow-ups...</div>
      ) : items.length === 0 ? (
        <div className={`${cardCls} p-6 text-center ${mutedCls}`}>No payment follow-ups in this category.</div>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => (
            <div key={item.id} className={`${cardCls} p-3.5 space-y-2.5`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[13px]">{item.client_name}</span>
                    <span className="px-2 py-0.5 rounded-full border border-current/20 text-[10.5px] font-medium">
                      {item.order_no}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[10.5px] font-semibold ${
                        item.effective_status === "Overdue"
                          ? "border-rose-500/40 text-rose-500 bg-rose-500/10"
                          : item.effective_status === "Completed"
                          ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-300 bg-emerald-500/10"
                          : "border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10"
                      }`}
                    >
                      {item.effective_status}
                      {item.days_overdue > 0 ? ` (${item.days_overdue}d overdue)` : ""}
                    </span>
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    Due: {item.due_date ? String(item.due_date).slice(0, 10) : "-"} · Next: {String(item.next_followup_date || "").slice(0, 10)} · Owner: {item.responsible_name || item.responsible_email || "Assigned"}
                  </div>
                  {(item.promised_date || item.last_outcome || item.notes) && (
                    <div className="text-[11px]">
                      {item.promised_date && <span className="font-medium mr-2">Promised: {String(item.promised_date).slice(0, 10)}</span>}
                      <span className={mutedCls}>{item.last_outcome || item.notes}</span>
                    </div>
                  )}
                </div>
                <div className="text-right tabular-nums">
                  <div className={`text-[10.5px] ${mutedCls}`}>Outstanding Balance</div>
                  <div className="text-[15px] font-semibold">{formatINR(item.outstanding_amount || 0)}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-current/10">
                {item.client_phone && (
                  <a href={`tel:${item.client_phone}`} className={AVEN_SURFACES.neutralBtn}>
                    <Phone className="w-3 h-3" /> Call
                  </a>
                )}
                <button type="button" disabled={busyId === item.id} onClick={() => void handleSendZohoEmail(item)} className={AVEN_SURFACES.neutralBtn}>
                  <Mail className="w-3 h-3" /> Zoho Email
                </button>
                {onOpenWhatsApp && (
                  <button
                    type="button"
                    onClick={() => onOpenWhatsApp({ id: item.order_id, order_no: item.order_no, client_name: item.client_name, outstanding_amount: item.outstanding_amount })}
                    className={AVEN_SURFACES.neutralBtn}
                  >
                    <MessageSquare className="w-3 h-3" /> WhatsApp
                  </button>
                )}
                <button type="button" disabled={busyId === item.id} onClick={() => void handleRescheduleOrLog(item, "reschedule")} className={AVEN_SURFACES.neutralBtn}>
                  <Calendar className="w-3 h-3" /> Reschedule
                </button>
                <button type="button" disabled={busyId === item.id} onClick={() => void handleRescheduleOrLog(item, "record_response")} className={AVEN_SURFACES.neutralBtn}>
                  <Clock className="w-3 h-3" /> Record Response
                </button>
                {onRecordPayment && item.outstanding_amount > 1 && (
                  <button type="button" onClick={() => onRecordPayment(item.order_id)} className={AVEN_SURFACES.primaryBtn}>
                    <Wallet className="w-3 h-3" /> Record Payment
                  </button>
                )}
                {onOpenOrder && (
                  <button type="button" onClick={() => onOpenOrder(item.order_id)} className={AVEN_SURFACES.neutralBtn}>
                    View Order
                  </button>
                )}
                {item.effective_status !== "Completed" && (
                  <button type="button" disabled={busyId === item.id} onClick={() => void handleRescheduleOrLog(item, "complete")} className={AVEN_SURFACES.neutralBtn}>
                    <CheckCircle2 className="w-3 h-3" /> Complete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
