"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Anchor,
  Calculator,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Globe2,
  Loader2,
  PackageCheck,
  Plus,
  RefreshCw,
  Ship,
} from "lucide-react";
import { notify } from "../lib/notify";
import { formatINR } from "../lib/format";

interface DirectImportsPanelProps {
  isDark: boolean;
  canManage?: boolean;
  canPay?: boolean;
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

export default function DirectImportsPanel({ isDark, canManage = true, canPay = true }: DirectImportsPanelProps) {
  const [subTab, setSubTab] = useState<"shipments" | "boe" | "charges" | "payments">("shipments");
  const [loading, setLoading] = useState(true);
  const [shipments, setShipments] = useState<any[]>([]);
  const [commercialInvoices, setCommercialInvoices] = useState<any[]>([]);
  const [billsOfEntry, setBillsOfEntry] = useState<any[]>([]);
  const [charges, setCharges] = useState<any[]>([]);
  const [landedCosts, setLandedCosts] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>("");
  const [saving, setSaving] = useState(false);

  // Forms (Progressive disclosure)
  const [showShipForm, setShowShipForm] = useState(false);
  const [shipForm, setShipForm] = useState({
    vendor_name: "",
    country_of_origin: "",
    transport_mode: "Sea",
    port_code: "INNSA1",
    port_name: "Nhava Sheva (JNPT)",
    bl_awb_no: "",
    shipment_date: new Date().toISOString().slice(0, 10),
    notes: "",
  });

  const [showCiForm, setShowCiForm] = useState(false);
  const [ciForm, setCiForm] = useState({
    invoice_no: "",
    invoice_date: new Date().toISOString().slice(0, 10),
    currency: "USD",
    foreign_amount: "",
    accounting_fx_rate: "84.5",
    incoterms: "FOB",
    item_name: "",
    hsn_sac: "",
    qty: "1",
    uom: "Nos",
    weight_kg: "0",
  });

  const [showBoeForm, setShowBoeForm] = useState(false);
  const [boeForm, setBoeForm] = useState({
    boe_no: "",
    boe_date: new Date().toISOString().slice(0, 10),
    port_code: "INNSA1",
    customs_fx_rate: "84.75",
    assessable_value: "",
    bcd_amount: "0",
    sws_amount: "0",
    import_igst_amount: "0",
    comp_cess_amount: "0",
    duty_challan_no: "",
    duty_paid_date: "",
    is_estimate: false,
  });

  const [showChgForm, setShowChgForm] = useState(false);
  const [chgForm, setChgForm] = useState({
    charge_type: "CHA & Clearance",
    vendor_name: "",
    invoice_no: "",
    base_amount: "",
    gst_amount: "0",
    gst_recoverable: true,
    allocation_method: "value",
    is_estimate: false,
  });

  const [showPayForm, setShowPayForm] = useState(false);
  const [payForm, setPayForm] = useState({
    commercial_invoice_id: "",
    payment_scope: "Foreign Supplier",
    vendor_name: "",
    payment_date: new Date().toISOString().slice(0, 10),
    currency: "USD",
    foreign_amount: "",
    bank_fx_rate: "84.8",
    inr_bank_debited: "",
    bank_charges: "0",
    bank_ref: "",
  });

  const loadImports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/procurement/imports", { cache: "no-store", headers: getTabHeaders() });
      if (res.ok) {
        const d = await res.json();
        setShipments(d.shipments || []);
        setCommercialInvoices(d.commercialInvoices || []);
        setBillsOfEntry(d.billsOfEntry || []);
        setCharges(d.charges || []);
        setLandedCosts(d.landedCosts || []);
        setPayments(d.payments || []);
        if (!selectedShipmentId && d.shipments?.[0]?.id) {
          setSelectedShipmentId(d.shipments[0].id);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [selectedShipmentId]);

  useEffect(() => {
    void loadImports();
  }, [loadImports]);

  const cardCls = `rounded-[12px] border p-3.5 ${
    isDark ? "bg-[#141418] border-white/12 text-white" : "bg-white border-black/10 text-[#080808]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#18181E] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;
  const btnPrimary = `h-8 px-3 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 ${
    isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
  }`;
  const btnGhost = `h-8 px-2.5 rounded-[8px] text-[12px] font-medium border inline-flex items-center gap-1.5 ${
    isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
  }`;

  const postAction = async (payload: Record<string, any>, successMsg: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/procurement/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(d.error || "Import action failed.");
        return null;
      }
      notify.success(successMsg);
      await loadImports();
      return d;
    } finally {
      setSaving(false);
    }
  };

  const activeShip = shipments.find((s) => s.id === selectedShipmentId) || shipments[0] || null;
  const activeShipCis = commercialInvoices.filter((c) => !activeShip || c.shipment_id === activeShip.id);
  const activeShipBoes = billsOfEntry.filter((b) => !activeShip || b.shipment_id === activeShip.id);
  const activeShipCharges = charges.filter((c) => !activeShip || c.shipment_id === activeShip.id);
  const activeShipLanded = landedCosts.filter((l) => !activeShip || l.shipment_id === activeShip.id);

  return (
    <div className="space-y-3" data-testid="direct-imports-panel">
      {/* Header Bar */}
      <div className={`${cardCls} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5`}>
        <div>
          <div className="flex items-center gap-2 font-semibold text-[14px]">
            <Globe2 className="w-4 h-4" />
            Direct Imports, Customs BOE & Landed Cost Workspace
          </div>
          <p className="text-[11.5px] opacity-65 mt-0.5">
            Track overseas POs, commercial invoices, Bills of Entry, CHA/freight allocation & realized FX differences.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {shipments.length > 0 && (
            <select
              value={activeShip?.id || ""}
              onChange={(e) => setSelectedShipmentId(e.target.value)}
              className={inputCls}
            >
              {shipments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shipment_no} · {s.vendor_name} ({s.customs_status})
                </option>
              ))}
            </select>
          )}
          {canManage && (
            <button type="button" onClick={() => setShowShipForm((v) => !v)} className={btnPrimary}>
              <Plus className="w-3.5 h-3.5" />
              New Import Shipment
            </button>
          )}
          <button type="button" onClick={loadImports} className={btnGhost} title="Refresh">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Create Shipment Form */}
      {showShipForm && canManage && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const d = await postAction({ action: "create_shipment", ...shipForm }, "Import shipment created.");
            if (d?.shipment?.id) {
              setSelectedShipmentId(d.shipment.id);
              setShowShipForm(false);
            }
          }}
          className={`${cardCls} grid grid-cols-1 sm:grid-cols-4 gap-2.5`}
        >
          <input required placeholder="Overseas Supplier Name *" value={shipForm.vendor_name} onChange={(e) => setShipForm({ ...shipForm, vendor_name: e.target.value })} className={inputCls} />
          <input placeholder="Country of Origin (e.g. Germany, China)" value={shipForm.country_of_origin} onChange={(e) => setShipForm({ ...shipForm, country_of_origin: e.target.value })} className={inputCls} />
          <select value={shipForm.transport_mode} onChange={(e) => setShipForm({ ...shipForm, transport_mode: e.target.value })} className={inputCls}>
            <option value="Sea">Sea Freight</option>
            <option value="Air">Air Freight</option>
            <option value="Courier">Express Courier</option>
          </select>
          <input placeholder="B/L or Air Waybill No" value={shipForm.bl_awb_no} onChange={(e) => setShipForm({ ...shipForm, bl_awb_no: e.target.value })} className={inputCls} />
          <input placeholder="Port Code (e.g. INNSA1)" value={shipForm.port_code} onChange={(e) => setShipForm({ ...shipForm, port_code: e.target.value })} className={inputCls} />
          <input type="date" value={shipForm.shipment_date} onChange={(e) => setShipForm({ ...shipForm, shipment_date: e.target.value })} className={inputCls} />
          <input placeholder="Notes" value={shipForm.notes} onChange={(e) => setShipForm({ ...shipForm, notes: e.target.value })} className={inputCls} />
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Create Shipment
          </button>
        </form>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: "shipments", label: `Shipments & Commercial Inv (${commercialInvoices.length})`, icon: Ship },
            { id: "boe", label: `Bill of Entry & IGST (${billsOfEntry.length})`, icon: Anchor },
            { id: "charges", label: `Charges & Landed Cost (${landedCosts.length})`, icon: Calculator },
            { id: "payments", label: `Remittances & FX (${payments.length})`, icon: CreditCard },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`h-8 px-3 rounded-[8px] text-[12px] font-medium whitespace-nowrap border inline-flex items-center gap-1.5 ${
              subTab === t.id
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
            }`}
          >
            <t.icon className="w-3.5 h-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Commercial Invoices */}
      {subTab === "shipments" && (
        <div className={`${cardCls} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[13px] font-semibold">
              {activeShip ? `Shipment ${activeShip.shipment_no} — ${activeShip.vendor_name} (${activeShip.transport_mode})` : "Commercial Invoices"}
            </div>
            {canManage && activeShip && (
              <button type="button" onClick={() => setShowCiForm((v) => !v)} className={btnGhost}>
                <Plus className="w-3.5 h-3.5" /> Add Commercial Invoice
              </button>
            )}
          </div>

          {showCiForm && activeShip && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const fa = Number(ciForm.foreign_amount || 0);
                const fx = Number(ciForm.accounting_fx_rate || 0);
                const d = await postAction(
                  {
                    action: "create_commercial_invoice",
                    shipment_id: activeShip.id,
                    invoice_no: ciForm.invoice_no,
                    invoice_date: ciForm.invoice_date,
                    currency: ciForm.currency,
                    foreign_amount: fa,
                    accounting_fx_rate: fx,
                    incoterms: ciForm.incoterms,
                    items: [
                      {
                        item_name: ciForm.item_name || "Imported Equipment",
                        hsn_sac: ciForm.hsn_sac,
                        qty: Number(ciForm.qty || 1),
                        uom: ciForm.uom,
                        weight_kg: Number(ciForm.weight_kg || 0),
                        foreign_total: fa,
                        inr_value: Number((fa * fx).toFixed(2)),
                      },
                    ],
                  },
                  "Commercial invoice booked in INR."
                );
                if (d) setShowCiForm(false);
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-2.5 rounded-[10px] border border-current/10"
            >
              <input required placeholder="Commercial Invoice No *" value={ciForm.invoice_no} onChange={(e) => setCiForm({ ...ciForm, invoice_no: e.target.value })} className={inputCls} />
              <input type="date" value={ciForm.invoice_date} onChange={(e) => setCiForm({ ...ciForm, invoice_date: e.target.value })} className={inputCls} />
              <select value={ciForm.currency} onChange={(e) => setCiForm({ ...ciForm, currency: e.target.value })} className={inputCls}>
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="CNY">CNY (¥)</option>
                <option value="JPY">JPY (¥)</option>
                <option value="AED">AED</option>
                <option value="SGD">SGD</option>
                <option value="CHF">CHF</option>
                <option value="INR">INR (₹)</option>
              </select>
              <input required type="number" step="0.01" placeholder="Foreign Invoice Amt *" value={ciForm.foreign_amount} onChange={(e) => setCiForm({ ...ciForm, foreign_amount: e.target.value })} className={inputCls} />
              <input required type="number" step="0.0001" placeholder="Accounting FX Rate *" value={ciForm.accounting_fx_rate} onChange={(e) => setCiForm({ ...ciForm, accounting_fx_rate: e.target.value })} className={inputCls} />
              <input placeholder="Incoterms (FOB/CIF/EXW)" value={ciForm.incoterms} onChange={(e) => setCiForm({ ...ciForm, incoterms: e.target.value })} className={inputCls} />
              <input required placeholder="Primary Imported Item *" value={ciForm.item_name} onChange={(e) => setCiForm({ ...ciForm, item_name: e.target.value })} className={inputCls} />
              <div className="flex gap-1.5">
                <input placeholder="HSN" value={ciForm.hsn_sac} onChange={(e) => setCiForm({ ...ciForm, hsn_sac: e.target.value })} className={`${inputCls} w-24`} />
                <input type="number" step="0.01" placeholder="Qty" value={ciForm.qty} onChange={(e) => setCiForm({ ...ciForm, qty: e.target.value })} className={`${inputCls} w-20`} />
                <button type="submit" disabled={saving} className={btnPrimary}>Save CI</button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-current/10 text-left opacity-65">
                  <th className="p-2">Invoice No</th>
                  <th className="p-2">Date</th>
                  <th className="p-2">Incoterms</th>
                  <th className="p-2 text-right">Foreign Value</th>
                  <th className="p-2 text-right">Acc. FX</th>
                  <th className="p-2 text-right">Booked INR</th>
                  <th className="p-2 text-right">Remitted INR</th>
                </tr>
              </thead>
              <tbody>
                {activeShipCis.map((c) => (
                  <tr key={c.id} className="border-b border-current/5">
                    <td className="p-2 font-medium">{c.invoice_no}</td>
                    <td className="p-2">{String(c.invoice_date || "").slice(0, 10)}</td>
                    <td className="p-2">{c.incoterms}</td>
                    <td className="p-2 text-right font-mono">{c.currency} {Number(c.foreign_amount).toFixed(2)}</td>
                    <td className="p-2 text-right font-mono">{Number(c.accounting_fx_rate).toFixed(2)}</td>
                    <td className="p-2 text-right font-semibold">{formatINR(Number(c.inr_value || 0))}</td>
                    <td className="p-2 text-right">{formatINR(Number(c.paid_inr_amount || 0))}</td>
                  </tr>
                ))}
                {activeShipCis.length === 0 && (
                  <tr><td colSpan={7} className="p-6 text-center opacity-55">No commercial invoices recorded for this shipment yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Bill of Entry & Customs */}
      {subTab === "boe" && (
        <div className={`${cardCls} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[13px] font-semibold">Bills of Entry, Customs Duty & Import IGST</div>
            {canManage && activeShip && (
              <button type="button" onClick={() => setShowBoeForm((v) => !v)} className={btnGhost}>
                <Plus className="w-3.5 h-3.5" /> Record Bill of Entry
              </button>
            )}
          </div>

          {showBoeForm && activeShip && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const d = await postAction({
                  action: "upsert_boe",
                  shipment_id: activeShip.id,
                  ...boeForm,
                  customs_fx_rate: Number(boeForm.customs_fx_rate || 0),
                  assessable_value: Number(boeForm.assessable_value || 0),
                  bcd_amount: Number(boeForm.bcd_amount || 0),
                  sws_amount: Number(boeForm.sws_amount || 0),
                  import_igst_amount: Number(boeForm.import_igst_amount || 0),
                  comp_cess_amount: Number(boeForm.comp_cess_amount || 0),
                }, "Bill of Entry customs assessment saved.");
                if (d) setShowBoeForm(false);
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-2.5 rounded-[10px] border border-current/10"
            >
              <input required placeholder="BOE Number *" value={boeForm.boe_no} onChange={(e) => setBoeForm({ ...boeForm, boe_no: e.target.value })} className={inputCls} />
              <input type="date" value={boeForm.boe_date} onChange={(e) => setBoeForm({ ...boeForm, boe_date: e.target.value })} className={inputCls} />
              <input required type="number" step="0.0001" placeholder="Customs FX Rate *" value={boeForm.customs_fx_rate} onChange={(e) => setBoeForm({ ...boeForm, customs_fx_rate: e.target.value })} className={inputCls} />
              <input required type="number" step="0.01" placeholder="Assessable Value (INR) *" value={boeForm.assessable_value} onChange={(e) => setBoeForm({ ...boeForm, assessable_value: e.target.value })} className={inputCls} />
              <input type="number" step="0.01" placeholder="BCD Amount (INR)" value={boeForm.bcd_amount} onChange={(e) => setBoeForm({ ...boeForm, bcd_amount: e.target.value })} className={inputCls} />
              <input type="number" step="0.01" placeholder="SWS Amount (INR)" value={boeForm.sws_amount} onChange={(e) => setBoeForm({ ...boeForm, sws_amount: e.target.value })} className={inputCls} />
              <input type="number" step="0.01" placeholder="Import IGST (Recoverable)" value={boeForm.import_igst_amount} onChange={(e) => setBoeForm({ ...boeForm, import_igst_amount: e.target.value })} className={inputCls} />
              <label className="flex items-center gap-1.5 text-[11.5px] px-1">
                <input type="checkbox" checked={boeForm.is_estimate} onChange={(e) => setBoeForm({ ...boeForm, is_estimate: e.target.checked })} />
                Indicative Estimate Only
              </label>
              <button type="submit" disabled={saving} className={btnPrimary}>Save BOE</button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-current/10 text-left opacity-65">
                  <th className="p-2">BOE No</th>
                  <th className="p-2">Date</th>
                  <th className="p-2 text-right">Assessable Val</th>
                  <th className="p-2 text-right">BCD + SWS</th>
                  <th className="p-2 text-right">Import IGST</th>
                  <th className="p-2">ITC Status</th>
                  <th className="p-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {activeShipBoes.map((b) => (
                  <tr key={b.id} className="border-b border-current/5">
                    <td className="p-2 font-medium">{b.boe_no} {b.is_estimate && <span className="text-[10px] opacity-60">(Est.)</span>}</td>
                    <td className="p-2">{String(b.boe_date || "").slice(0, 10)}</td>
                    <td className="p-2 text-right">{formatINR(Number(b.assessable_value || 0))}</td>
                    <td className="p-2 text-right">{formatINR(Number(b.bcd_amount || 0) + Number(b.sws_amount || 0))}</td>
                    <td className="p-2 text-right font-semibold">{formatINR(Number(b.import_igst_amount || 0))}</td>
                    <td className="p-2">{b.itc_status}</td>
                    <td className="p-2 text-right">
                      {canManage && Number(b.import_igst_amount || 0) > 0 && b.itc_status !== "Verified Eligible" && (
                        <button
                          type="button"
                          onClick={() =>
                            postAction({
                              action: "update_boe_itc",
                              boe_id: b.id,
                              itc_status: "Verified Eligible",
                              itc_eligible_amount: Number(b.import_igst_amount || 0),
                              itc_claimed_amount: Number(b.import_igst_amount || 0),
                            }, "Import IGST verified as eligible ITC.")
                          }
                          className={btnGhost}
                        >
                          <FileCheck2 className="w-3 h-3" /> Verify IGST ITC
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {activeShipBoes.length === 0 && (
                  <tr><td colSpan={7} className="p-6 text-center opacity-55">No Bills of Entry recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Additional Charges & Landed Cost */}
      {subTab === "charges" && (
        <div className={`${cardCls} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[13px] font-semibold">Import Charges & Item-Wise Landed Cost</div>
            <div className="flex flex-wrap gap-2">
              {canManage && activeShip && (
                <>
                  <button type="button" onClick={() => setShowChgForm((v) => !v)} className={btnGhost}>
                    <Plus className="w-3.5 h-3.5" /> Add Freight / CHA Charge
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => postAction({ action: "calculate_landed_cost", shipment_id: activeShip.id, post_to_stock: false }, "Landed cost allocated exact to paisa.")}
                    className={btnGhost}
                  >
                    <Calculator className="w-3.5 h-3.5" /> Calculate Landed Cost
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => postAction({ action: "calculate_landed_cost", shipment_id: activeShip.id, post_to_stock: true }, "Landed cost calculated & posted to Store stock.")}
                    className={btnPrimary}
                  >
                    <PackageCheck className="w-3.5 h-3.5" /> Calculate & Post to Stock
                  </button>
                </>
              )}
            </div>
          </div>

          {showChgForm && activeShip && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const d = await postAction({
                  action: "add_charge",
                  shipment_id: activeShip.id,
                  ...chgForm,
                  base_amount: Number(chgForm.base_amount || 0),
                  gst_amount: Number(chgForm.gst_amount || 0),
                }, "Import charge recorded.");
                if (d) setShowChgForm(false);
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-2.5 rounded-[10px] border border-current/10"
            >
              <select value={chgForm.charge_type} onChange={(e) => setChgForm({ ...chgForm, charge_type: e.target.value })} className={inputCls}>
                <option value="International Freight">International Freight</option>
                <option value="Marine Insurance">Marine Insurance</option>
                <option value="CHA & Clearance">CHA & Clearance</option>
                <option value="Port Handling">Port Handling</option>
                <option value="Documentation">Documentation</option>
                <option value="Local Transport">Local Transport</option>
                <option value="Demurrage / Storage">Demurrage / Storage</option>
              </select>
              <input placeholder="Service Provider / CHA" value={chgForm.vendor_name} onChange={(e) => setChgForm({ ...chgForm, vendor_name: e.target.value })} className={inputCls} />
              <input required type="number" step="0.01" placeholder="Base Charge (INR) *" value={chgForm.base_amount} onChange={(e) => setChgForm({ ...chgForm, base_amount: e.target.value })} className={inputCls} />
              <input type="number" step="0.01" placeholder="GST Amount (INR)" value={chgForm.gst_amount} onChange={(e) => setChgForm({ ...chgForm, gst_amount: e.target.value })} className={inputCls} />
              <select value={chgForm.allocation_method} onChange={(e) => setChgForm({ ...chgForm, allocation_method: e.target.value })} className={inputCls}>
                <option value="value">Allocate by Value</option>
                <option value="quantity">Allocate by Quantity</option>
                <option value="weight">Allocate by Weight</option>
              </select>
              <label className="flex items-center gap-1.5 text-[11.5px]">
                <input type="checkbox" checked={chgForm.gst_recoverable} onChange={(e) => setChgForm({ ...chgForm, gst_recoverable: e.target.checked })} />
                GST Recoverable (Exclude from Cost)
              </label>
              <button type="submit" disabled={saving} className={btnPrimary}>Save Charge</button>
            </form>
          )}

          {activeShipCharges.length > 0 && (
            <div className="text-[11.5px] opacity-80 flex flex-wrap gap-2">
              {activeShipCharges.map((c) => (
                <span key={c.id} className="px-2 py-1 rounded-md border border-current/10">
                  {c.charge_type}: {formatINR(Number(c.base_amount || 0))} {Number(c.gst_amount || 0) > 0 ? `+ GST ${formatINR(Number(c.gst_amount))}` : ""}
                </span>
              ))}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-current/10 text-left opacity-65">
                  <th className="p-2">Item</th>
                  <th className="p-2 text-right">Qty</th>
                  <th className="p-2 text-right">FOB/CIF INR</th>
                  <th className="p-2 text-right">Non-Rec Duty</th>
                  <th className="p-2 text-right">Allocated Chg</th>
                  <th className="p-2 text-right">Total Landed</th>
                  <th className="p-2 text-right">Unit Landed Cost</th>
                  <th className="p-2 text-right">Rec. IGST (Excl.)</th>
                </tr>
              </thead>
              <tbody>
                {activeShipLanded.map((l) => (
                  <tr key={l.id} className="border-b border-current/5">
                    <td className="p-2 font-medium">{l.item_name} {l.is_provisional && <span className="text-[10px] opacity-60">(Provisional)</span>}</td>
                    <td className="p-2 text-right">{Number(l.qty)} {l.uom}</td>
                    <td className="p-2 text-right">{formatINR(Number(l.fob_cif_inr || 0))}</td>
                    <td className="p-2 text-right">{formatINR(Number(l.non_recoverable_duty || 0))}</td>
                    <td className="p-2 text-right">{formatINR(Number(l.allocated_charges || 0))}</td>
                    <td className="p-2 text-right font-semibold">{formatINR(Number(l.total_landed_cost || 0))}</td>
                    <td className="p-2 text-right font-mono">{formatINR(Number(l.landed_unit_cost || 0))}</td>
                    <td className="p-2 text-right opacity-75">{formatINR(Number(l.recoverable_igst || 0))}</td>
                  </tr>
                ))}
                {activeShipLanded.length === 0 && (
                  <tr><td colSpan={8} className="p-6 text-center opacity-55">Click Calculate Landed Cost to compute itemized landed valuation.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 4: Foreign Remittances & Customs/CHA Payments */}
      {subTab === "payments" && (
        <div className={`${cardCls} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[13px] font-semibold">Import Remittances, Duty Payments & Realized FX Differences</div>
            {canPay && activeShip && (
              <button type="button" onClick={() => setShowPayForm((v) => !v)} className={btnPrimary}>
                <Plus className="w-3.5 h-3.5" /> Record Import Payment
              </button>
            )}
          </div>

          {showPayForm && activeShip && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const d = await postAction({
                  action: "record_import_payment",
                  shipment_id: activeShip.id,
                  ...payForm,
                  foreign_amount: Number(payForm.foreign_amount || 0),
                  bank_fx_rate: Number(payForm.bank_fx_rate || 0),
                  inr_bank_debited: Number(payForm.inr_bank_debited || 0),
                  bank_charges: Number(payForm.bank_charges || 0),
                }, "Import remittance posted with realized FX calculation.");
                if (d) setShowPayForm(false);
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-2.5 rounded-[10px] border border-current/10"
            >
              <select value={payForm.payment_scope} onChange={(e) => setPayForm({ ...payForm, payment_scope: e.target.value })} className={inputCls}>
                <option value="Foreign Supplier">Foreign Supplier Remittance</option>
                <option value="Supplier Advance">Overseas Supplier Advance</option>
                <option value="Customs Duty">Customs Duty / ICEGATE</option>
                <option value="CHA / Service">CHA / Freight Service</option>
              </select>
              <select
                value={payForm.commercial_invoice_id}
                onChange={(e) => {
                  const cid = e.target.value;
                  const chosen = activeShipCis.find((c) => c.id === cid);
                  setPayForm({ ...payForm, commercial_invoice_id: cid, currency: chosen?.currency || payForm.currency });
                }}
                className={inputCls}
              >
                <option value="">Optional Commercial Invoice...</option>
                {activeShipCis.map((c) => <option key={c.id} value={c.id}>{c.invoice_no} ({c.currency} {c.foreign_amount})</option>)}
              </select>
              <select value={payForm.currency} onChange={(e) => setPayForm({ ...payForm, currency: e.target.value })} className={inputCls}>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="CNY">CNY</option>
                <option value="JPY">JPY</option>
                <option value="AED">AED</option>
                <option value="SGD">SGD</option>
                <option value="INR">INR</option>
              </select>
              <input type="date" value={payForm.payment_date} onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })} className={inputCls} />
              <input type="number" step="0.01" placeholder="Foreign Amount" value={payForm.foreign_amount} onChange={(e) => setPayForm({ ...payForm, foreign_amount: e.target.value })} className={inputCls} />
              <input type="number" step="0.0001" placeholder="Bank Remittance FX Rate" value={payForm.bank_fx_rate} onChange={(e) => setPayForm({ ...payForm, bank_fx_rate: e.target.value })} className={inputCls} />
              <input required type="number" step="0.01" placeholder="Actual INR Bank Debited *" value={payForm.inr_bank_debited} onChange={(e) => setPayForm({ ...payForm, inr_bank_debited: e.target.value })} className={inputCls} />
              <input type="number" step="0.01" placeholder="Bank Swift Charges (INR)" value={payForm.bank_charges} onChange={(e) => setPayForm({ ...payForm, bank_charges: e.target.value })} className={inputCls} />
              <button type="submit" disabled={saving} className={btnPrimary}>Post Payment</button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-current/10 text-left opacity-65">
                  <th className="p-2">Date</th>
                  <th className="p-2">Scope</th>
                  <th className="p-2">Party</th>
                  <th className="p-2 text-right">Foreign Amt</th>
                  <th className="p-2 text-right">INR Debited</th>
                  <th className="p-2 text-right">Bank Charges</th>
                  <th className="p-2 text-right">FX Diff</th>
                  <th className="p-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-current/5">
                    <td className="p-2">{String(p.payment_date || "").slice(0, 10)}</td>
                    <td className="p-2">{p.payment_scope} {p.status === "Reversed" || p.status === "Reversal" ? `(${p.status})` : ""}</td>
                    <td className="p-2">{p.vendor_name}</td>
                    <td className="p-2 text-right font-mono">{Number(p.foreign_amount || 0) > 0 ? `${p.currency} ${Number(p.foreign_amount).toFixed(2)}` : "-"}</td>
                    <td className="p-2 text-right font-semibold">{formatINR(Number(p.inr_bank_debited || 0))}</td>
                    <td className="p-2 text-right">{formatINR(Number(p.bank_charges || 0))}</td>
                    <td className="p-2 text-right">{formatINR(Number(p.fx_gain_loss || 0))}</td>
                    <td className="p-2 text-right">
                      {canPay && p.status !== "Reversed" && p.status !== "Reversal" && (
                        <button
                          type="button"
                          onClick={() => postAction({ action: "reverse_payment", payment_id: p.id, reason: "Reversed from Direct Imports workspace" }, "Import remittance reversed.")}
                          className={btnGhost}
                        >
                          Reverse
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {payments.length === 0 && (
                  <tr><td colSpan={8} className="p-6 text-center opacity-55">No import payments recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
