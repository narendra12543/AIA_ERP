"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Camera,
  CheckCircle2,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Truck,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES } from "../lib/design-system";
import { exportElementsToPdf } from "../lib/pdf-export";
import type { CompanyInfo, User } from "../lib/types";

interface DeliveryChallansWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  company: CompanyInfo;
  initialOrderId?: string;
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

export default function DeliveryChallansWorkspace({
  theme,
  currentUser,
  company,
  initialOrderId,
}: DeliveryChallansWorkspaceProps) {
  const isDark = theme === "dark";
  const [loading, setLoading] = useState(true);
  const [challans, setChallans] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Create Form
  const [showCreate, setShowCreate] = useState(Boolean(initialOrderId));
  const [linkedOrderId, setLinkedOrderId] = useState(initialOrderId || "");
  const [consigneeName, setConsigneeName] = useState("");
  const [consigneeGstin, setConsigneeGstin] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("27-Maharashtra");
  const [purpose, setPurpose] = useState("Material movement for installation");
  const [challanDate, setChallanDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [transporter, setTransporter] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [lrNo, setLrNo] = useState("");
  const [ewayBill, setEwayBill] = useState("");
  const [itemDesc, setItemDesc] = useState("");
  const [itemHsn, setItemHsn] = useState("84798999");
  const [itemQty, setItemQty] = useState("1");
  const [itemUnit, setItemUnit] = useState("Set");
  const [taxableValue, setTaxableValue] = useState("0");
  const [remarks, setRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Selected Challan PDF Preview & Acknowledgment
  const [previewChallan, setPreviewChallan] = useState<any | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "ALL") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const [cRes, oRes] = await Promise.all([
        fetch(`/api/challans?${qs.toString()}`, { cache: "no-store", headers: getTabHeaders() }),
        fetch(`/api/finance/orders`, { cache: "no-store", headers: getTabHeaders() }).catch(() => null),
      ]);
      if (cRes.ok) {
        const j = await cRes.json();
        setChallans(Array.isArray(j.items) ? j.items : []);
      }
      if (oRes?.ok) {
        const oj = await oRes.json();
        const ordList = Array.isArray(oj.items) ? oj.items : [];
        setOrders(ordList);
        if (initialOrderId) {
          const found = ordList.find((x: any) => x.id === initialOrderId);
          if (found) {
            setConsigneeName(found.client_name || "");
            setConsigneeGstin(found.customer_gstin || "");
            setDeliveryAddress(found.client_address || "");
            setPlaceOfSupply(found.place_of_supply || "27-Maharashtra");
            setItemDesc(found.project_name || "");
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, initialOrderId]);

  useEffect(() => {
    const t = setTimeout(() => void loadData(), 150);
    return () => clearTimeout(t);
  }, [loadData]);

  const handleOrderPick = (ordId: string) => {
    setLinkedOrderId(ordId);
    const o = orders.find((x) => x.id === ordId);
    if (o) {
      setConsigneeName(o.client_name || "");
      setConsigneeGstin(o.customer_gstin || "");
      setDeliveryAddress(o.client_address || "");
      setPlaceOfSupply(o.place_of_supply || "27-Maharashtra");
      if (!itemDesc) setItemDesc(o.project_name || "");
      if (Number(o.basic_value || 0) > 0) setTaxableValue(String(o.basic_value));
    }
  };

  const handleCreateChallan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/challans", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          finance_order_id: linkedOrderId || undefined,
          consignee_name: consigneeName,
          consignee_gstin: consigneeGstin,
          delivery_address: deliveryAddress,
          place_of_supply: placeOfSupply,
          purpose,
          challan_date: challanDate,
          transporter,
          vehicle_no: vehicleNo,
          lr_no: lrNo,
          eway_bill_no: ewayBill,
          taxable_value: Number(taxableValue || 0),
          remarks,
          items: [{ description: itemDesc || "Automation Material", hsn: itemHsn, qty: Number(itemQty || 1), unit: itemUnit }],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error || "Failed to create Delivery Challan.");
        return;
      }
      notify.success(`Delivery Challan ${j.challan_no} issued!`);
      setShowCreate(false);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcknowledge = async (ch: any) => {
    const recName = window.prompt("Receiver Name / Site Engineer Acknowledgment:", ch.consignee_name || "");
    if (!recName) return;
    const res = await fetch("/api/challans", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({
        action: "acknowledge",
        id: ch.id,
        status: "Delivered",
        acknowledgment_name: recName,
        acknowledgment_date: new Date().toISOString().slice(0, 10),
      }),
    });
    if (res.ok) {
      notify.success("Delivery Challan marked Delivered with receiver acknowledgment.");
      await loadData();
    }
  };

  const handleUploadSitePhoto = async (ch: any, file: File | null) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("folder", "challan_ack");
    const up = await fetch("/api/upload", { method: "POST", headers: getTabHeaders(), body: fd });
    const uj = await up.json().catch(() => ({}));
    if (!up.ok || !uj.url) {
      notify.error(uj.error || "Upload failed.");
      return;
    }
    const existing = Array.isArray(ch.acknowledgment_attachments) ? ch.acknowledgment_attachments : [];
    const next = [...existing, { url: uj.url, name: file.name, uploadedAt: new Date().toISOString() }];
    await fetch("/api/challans", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ action: "acknowledge", id: ch.id, status: ch.status, acknowledgment_attachments: next }),
    });
    notify.success("Signed acknowledgment / photo attached.");
    await loadData();
  };

  const handleExportChallanPdf = async (ch: any) => {
    setPreviewChallan(ch);
    setExportingPdf(true);
    setTimeout(async () => {
      try {
        const el = document.getElementById("export_challan_sheet");
        if (!el) return;
        const ok = await exportElementsToPdf({
          fileName: `${String(ch.challan_no || "DC").replace(/[\\/]/g, "-")}_Delivery_Challan.pdf`,
          elements: [el],
        });
        if (ok) notify.success("Delivery Challan PDF exported.");
      } finally {
        setExportingPdf(false);
      }
    }, 150);
  };

  const cardCls = AVEN_SURFACES.card;
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";

  return (
    <div data-testid="delivery-challans-workspace" className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-4 text-xs">
      <div className={`${cardCls} p-4 flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h2 className="text-[15px] font-semibold flex items-center gap-2">
            <Truck className="w-4 h-4" /> Delivery Challans (Non-Invoice Material Movement)
          </h2>
          <p className={`text-[11.5px] mt-0.5 ${mutedCls}`}>
            Job work, fabrication, site installation movement, partial deliveries &amp; signed acknowledgments. Never duplicates GST sales turnover.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void loadData()} className={AVEN_SURFACES.neutralBtn}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button type="button" data-testid="create-challan-btn" onClick={() => setShowCreate((v) => !v)} className={AVEN_SURFACES.primaryBtn}>
            <Plus className="w-3.5 h-3.5" /> New Delivery Challan
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search challan no., consignee, vehicle, order..."
            className={AVEN_SURFACES.input + " pl-8"}
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={AVEN_SURFACES.select + " w-auto"}>
          <option value="ALL">All Statuses</option>
          {["Draft", "Issued", "Dispatched", "Delivered", "Returned", "Cancelled"].map((s) => (
            <option key={s} value={s} className={isDark ? "bg-[#121216]" : "bg-white"}>{s}</option>
          ))}
        </select>
      </div>

      {/* Create Form */}
      {showCreate && (
        <form onSubmit={handleCreateChallan} className={`${cardCls} p-4 space-y-3`}>
          <div className="flex items-center justify-between">
            <h3 className="text-[13.5px] font-semibold">Issue New Delivery Challan</h3>
            <button type="button" onClick={() => setShowCreate(false)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Link Customer Order (Optional — Auto-fills Consignee)</label>
              <select value={linkedOrderId} onChange={(e) => handleOrderPick(e.target.value)} className={AVEN_SURFACES.select}>
                <option value="">Independent Movement / Select Order...</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id} className={isDark ? "bg-[#121216]" : "bg-white"}>
                    {o.order_no} — {o.client_name} ({o.project_name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Challan Date</label>
              <input type="date" value={challanDate} onChange={(e) => setChallanDate(e.target.value)} className={AVEN_SURFACES.input} required />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Consignee Name *</label>
              <input type="text" value={consigneeName} onChange={(e) => setConsigneeName(e.target.value)} className={AVEN_SURFACES.input} required />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Consignee GSTIN (If Any)</label>
              <input type="text" value={consigneeGstin} onChange={(e) => setConsigneeGstin(e.target.value.toUpperCase())} maxLength={15} className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Movement Purpose</label>
              <select value={purpose} onChange={(e) => setPurpose(e.target.value)} className={AVEN_SURFACES.select}>
                {[
                  "Material movement for installation",
                  "Job work",
                  "Fabrication or processing",
                  "Returnable material",
                  "Non-supply movement",
                  "Other legally permitted movement",
                ].map((p) => (
                  <option key={p} value={p} className={isDark ? "bg-[#121216]" : "bg-white"}>{p}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Delivery / Site Address</label>
              <input type="text" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Place of Supply</label>
              <input type="text" value={placeOfSupply} onChange={(e) => setPlaceOfSupply(e.target.value)} className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Material Description *</label>
              <input type="text" value={itemDesc} onChange={(e) => setItemDesc(e.target.value)} className={AVEN_SURFACES.input} required />
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>HSN</label>
                <input type="text" value={itemHsn} onChange={(e) => setItemHsn(e.target.value)} className={AVEN_SURFACES.input} />
              </div>
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>Qty</label>
                <input type="number" step="0.01" min="0.01" value={itemQty} onChange={(e) => setItemQty(e.target.value)} className={AVEN_SURFACES.input} />
              </div>
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>Unit</label>
                <input type="text" value={itemUnit} onChange={(e) => setItemUnit(e.target.value)} className={AVEN_SURFACES.input} />
              </div>
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Consignment Value (₹)</label>
              <input type="number" step="0.01" min="0" value={taxableValue} onChange={(e) => setTaxableValue(e.target.value)} className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Transporter</label>
              <input type="text" value={transporter} onChange={(e) => setTransporter(e.target.value)} className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Vehicle No</label>
              <input type="text" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>LR / E-Way Bill Ref</label>
              <input type="text" value={lrNo || ewayBill} onChange={(e) => { setLrNo(e.target.value); setEwayBill(e.target.value); }} className={AVEN_SURFACES.input} />
            </div>
            <div className="sm:col-span-3">
              <input type="text" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Remarks / handling instructions..." className={AVEN_SURFACES.input} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" disabled={submitting} className={AVEN_SURFACES.primaryBtn}>
              {submitting ? "Issuing..." : "Issue Delivery Challan"}
            </button>
          </div>
        </form>
      )}

      {/* List */}
      {loading ? (
        <div className="py-10 text-center opacity-60">Loading Delivery Challans...</div>
      ) : challans.length === 0 ? (
        <div className={`${cardCls} p-8 text-center ${mutedCls}`}>No delivery challans found.</div>
      ) : (
        <div className="space-y-2.5">
          {challans.map((ch) => (
            <div key={ch.id} className={`${cardCls} p-3.5 flex flex-wrap items-center justify-between gap-3`}>
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[13px]">{ch.challan_no}</span>
                  <span className="px-2 py-0.5 rounded-full border border-current/20 text-[10.5px] font-medium">{ch.status}</span>
                  {ch.order_no && <span className="px-2 py-0.5 rounded border border-current/15 text-[10.5px]">Order {ch.order_no}</span>}
                </div>
                <div className="text-[12px] font-medium">{ch.consignee_name || ch.client_name} · {ch.purpose}</div>
                <div className={`text-[11px] ${mutedCls}`}>
                  Date: {String(ch.challan_date || ch.created_at || "").slice(0, 10)} · {ch.transporter || "Direct"} {ch.vehicle_no ? `(${ch.vehicle_no})` : ""}
                  {ch.acknowledgment_name && ` · Ack by: ${ch.acknowledgment_name}`}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={() => setPreviewChallan(ch)} className={AVEN_SURFACES.neutralBtn}>
                  <FileText className="w-3.5 h-3.5" /> Preview
                </button>
                <button type="button" disabled={exportingPdf} onClick={() => void handleExportChallanPdf(ch)} className={AVEN_SURFACES.primaryBtn}>
                  <Printer className="w-3.5 h-3.5" /> Export PDF
                </button>
                {ch.status !== "Delivered" && (
                  <button type="button" onClick={() => void handleAcknowledge(ch)} className={AVEN_SURFACES.neutralBtn}>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Mark Delivered
                  </button>
                )}
                <label className={`${AVEN_SURFACES.neutralBtn} cursor-pointer`}>
                  <Camera className="w-3.5 h-3.5" /> Site Photo
                  <input type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => void handleUploadSitePhoto(ch, e.target.files?.[0] || null)} />
                </label>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Printable A4 Delivery Challan Modal */}
      {previewChallan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Delivery Challan PDF Preview">
          <div className="w-full max-w-[220mm] space-y-2 my-auto">
            <div className="flex items-center justify-between bg-[#101014] text-white px-4 py-2.5 rounded-xl no-print">
              <span className="text-xs font-semibold">Delivery Challan — {previewChallan.challan_no}</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void handleExportChallanPdf(previewChallan)} className="px-3 py-1 rounded bg-white text-black text-xs font-semibold cursor-pointer">
                  Download PDF
                </button>
                <button type="button" onClick={() => setPreviewChallan(null)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
            </div>

            <div
              id="export_challan_sheet"
              className="a4-sheet bg-white text-black mx-auto shadow-2xl"
              style={{ width: "210mm", minHeight: "297mm", padding: "12mm", fontFamily: "Geist, Arial, sans-serif", fontSize: "10px", boxSizing: "border-box" }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "2px solid #080808", paddingBottom: "8px", marginBottom: "10px" }}>
                <div>
                  <div style={{ fontSize: "16px", fontWeight: 700, letterSpacing: "-0.02em" }}>
                    {previewChallan.consignor_snapshot?.name || company.name || "Aven Industrial Automation"}
                  </div>
                  <div style={{ fontSize: "9.5px", marginTop: "2px", maxWidth: "110mm" }}>
                    {previewChallan.consignor_snapshot?.address || company.address}
                  </div>
                  <div style={{ fontSize: "9.5px", marginTop: "2px" }}>
                    GSTIN: <strong>{previewChallan.consignor_snapshot?.gstin || company.gstin}</strong>
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: "15px", fontWeight: 700, letterSpacing: "0.04em" }}>DELIVERY CHALLAN</div>
                  <div style={{ fontSize: "9px", color: "#52525B", marginTop: "2px" }}>(Under Rule 55 of CGST Rules — Not a Tax Invoice)</div>
                  <div style={{ marginTop: "6px", fontSize: "10.5px" }}>
                    <strong>No:</strong> {previewChallan.challan_no}
                  </div>
                  <div style={{ fontSize: "10px" }}>
                    <strong>Date:</strong> {String(previewChallan.challan_date || previewChallan.created_at || "").slice(0, 10)}
                  </div>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "12px" }}>
                <div style={{ border: "1px solid #080808", padding: "8px" }}>
                  <div style={{ fontSize: "9px", fontWeight: 700, textTransform: "uppercase", marginBottom: "4px" }}>Consignee / Receiver</div>
                  <div style={{ fontSize: "11px", fontWeight: 700 }}>{previewChallan.consignee_name || previewChallan.client_name}</div>
                  <div style={{ marginTop: "3px" }}>{previewChallan.delivery_address || "-"}</div>
                  <div style={{ marginTop: "3px" }}>GSTIN: {previewChallan.consignee_gstin || "Unregistered"}</div>
                  <div style={{ marginTop: "2px" }}>Place of Supply: {previewChallan.place_of_supply || "-"}</div>
                </div>
                <div style={{ border: "1px solid #080808", padding: "8px" }}>
                  <div style={{ fontSize: "9px", fontWeight: 700, textTransform: "uppercase", marginBottom: "4px" }}>Transport &amp; Reference</div>
                  <div><strong>Purpose:</strong> {previewChallan.purpose}</div>
                  <div style={{ marginTop: "2px" }}><strong>Order Ref:</strong> {previewChallan.order_no || "-"}</div>
                  <div style={{ marginTop: "2px" }}><strong>Transporter:</strong> {previewChallan.transporter || "-"}</div>
                  <div style={{ marginTop: "2px" }}><strong>Vehicle No:</strong> {previewChallan.vehicle_no || "-"}</div>
                  <div style={{ marginTop: "2px" }}><strong>LR / E-Way:</strong> {previewChallan.eway_bill_no || previewChallan.lr_no || "-"}</div>
                </div>
              </div>

              <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: "14px" }}>
                <thead>
                  <tr style={{ background: "#080808", color: "#fff" }}>
                    <th style={{ padding: "6px", border: "1px solid #080808", textAlign: "left", width: "36px" }}>#</th>
                    <th style={{ padding: "6px", border: "1px solid #080808", textAlign: "left" }}>Description of Material</th>
                    <th style={{ padding: "6px", border: "1px solid #080808", textAlign: "center", width: "80px" }}>HSN</th>
                    <th style={{ padding: "6px", border: "1px solid #080808", textAlign: "right", width: "70px" }}>Qty</th>
                    <th style={{ padding: "6px", border: "1px solid #080808", textAlign: "center", width: "60px" }}>Unit</th>
                  </tr>
                </thead>
                <tbody>
                  {(Array.isArray(previewChallan.items) && previewChallan.items.length > 0 ? previewChallan.items : [{ description: "Automation System / Material Dispatch", hsn: "-", qty: 1, unit: "Lot" }]).map((it: any, idx: number) => (
                    <tr key={idx}>
                      <td style={{ padding: "6px", border: "1px solid #080808" }}>{idx + 1}</td>
                      <td style={{ padding: "6px", border: "1px solid #080808" }}>{it.description || it.product_name || "-"}</td>
                      <td style={{ padding: "6px", border: "1px solid #080808", textAlign: "center" }}>{it.hsn || "-"}</td>
                      <td style={{ padding: "6px", border: "1px solid #080808", textAlign: "right" }}>{it.qty ?? 1}</td>
                      <td style={{ padding: "6px", border: "1px solid #080808", textAlign: "center" }}>{it.unit || "Set"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ border: "1px solid #080808", padding: "8px", marginBottom: "18px" }}>
                <strong>Approximate Consignment Value:</strong> ₹{Number(previewChallan.taxable_value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })} ·{" "}
                <strong>Remarks:</strong> {previewChallan.remarks || "Goods dispatched strictly for specified movement purpose (Not for direct sale)."}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "18px", marginTop: "32px" }}>
                <div style={{ borderTop: "1px solid #080808", paddingTop: "6px" }}>
                  <div style={{ fontWeight: 700 }}>Receiver&apos;s Signature &amp; Acknowledgment</div>
                  <div style={{ marginTop: "4px", color: "#52525B" }}>
                    {previewChallan.acknowledgment_name ? `Signed by: ${previewChallan.acknowledgment_name} (${previewChallan.acknowledgment_date || ""})` : "Name, Date & Stamp"}
                  </div>
                </div>
                <div style={{ borderTop: "1px solid #080808", paddingTop: "6px", textAlign: "right" }}>
                  <div style={{ fontWeight: 700 }}>For {previewChallan.consignor_snapshot?.name || company.name || "Aven Industrial Automation"}</div>
                  <div style={{ marginTop: "4px", color: "#52525B" }}>Authorized Signatory ({previewChallan.authorized_signatory || currentUser.name})</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
