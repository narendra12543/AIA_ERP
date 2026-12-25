"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Download,
  Edit3,
  FileText,
  Mail,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES } from "../lib/design-system";
import { exportElementsToPdf } from "../lib/pdf-export";
import { formatIsoToDdMmYyyy } from "../lib/vba-engine";
import DeliveryChallanDocument from "./DeliveryChallanDocument";
import ActionOverflowMenu from "./ActionOverflowMenu";
import ContextualReportMenu from "./ContextualReportMenu";
import type { DeliveryChallanLineItem } from "../lib/challan-document";
import type { CompanyInfo, User } from "../lib/types";

interface DeliveryChallansWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  company: CompanyInfo;
  initialOrderId?: string;
}

interface EditableChallanItem extends DeliveryChallanLineItem {
  selected?: boolean;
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

  // Create / Edit Form
  const [showCreate, setShowCreate] = useState(Boolean(initialOrderId));
  const [editingChallanId, setEditingChallanId] = useState<string | null>(null);
  const [linkedOrderId, setLinkedOrderId] = useState(initialOrderId || "");
  const [loadingOrderItems, setLoadingOrderItems] = useState(false);
  const [consigneeName, setConsigneeName] = useState("");
  const [consigneeGstin, setConsigneeGstin] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState(company?.state || "");
  const [purpose, setPurpose] = useState("Material movement for installation");
  const [challanDate, setChallanDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [transporter, setTransporter] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [lrNo, setLrNo] = useState("");
  const [ewayBill, setEwayBill] = useState("");
  const [items, setItems] = useState<EditableChallanItem[]>([
    {
      description: "",
      hsn: "84798999",
      qty: 1,
      unit: "Set",
      rate: 0,
      approx_value: 0,
      selected: true,
    },
  ]);
  const [taxableValueOverride, setTaxableValueOverride] = useState<string>("");
  const [remarks, setRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Selected Challan Preview & PDF Download
  const [previewChallan, setPreviewChallan] = useState<any | null>(null);
  const [exportTargetChallan, setExportTargetChallan] = useState<any | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const computedItemsTotal = useMemo(
    () =>
      items
        .filter((it) => it.selected !== false && Number(it.qty || 0) > 0)
        .reduce((s, it) => s + Number(it.approx_value || 0), 0),
    [items]
  );

  const loadOrderItems = useCallback(
    async (ordId: string, excludeChallanId?: string, prefillFromChallan?: any[]) => {
      if (!ordId) return;
      setLoadingOrderItems(true);
      try {
        const qs = new URLSearchParams({ orderItemsFor: ordId });
        if (excludeChallanId) qs.set("excludeChallanId", excludeChallanId);
        const res = await fetch(`/api/challans?${qs.toString()}`, {
          cache: "no-store",
          headers: getTabHeaders(),
        });
        if (!res.ok) return;
        const j = await res.json();
        const ord = j.order;
        if (ord && !prefillFromChallan) {
          setConsigneeName(ord.client_name || "");
          setConsigneeGstin(ord.customer_gstin || "");
          setDeliveryAddress(ord.client_address || "");
          setPlaceOfSupply(ord.place_of_supply || company?.state || "");
        }
        const ordItems = Array.isArray(j.items) ? j.items : [];
        if (ordItems.length > 0) {
          const existingMap = new Map<string, any>();
          if (Array.isArray(prefillFromChallan)) {
            for (const ei of prefillFromChallan) {
              if (ei.order_item_id) existingMap.set(String(ei.order_item_id), ei);
            }
          }
          setItems(
            ordItems.map((oi: any) => {
              const existing = existingMap.get(String(oi.order_item_id));
              const remaining = Number(oi.remaining_qty ?? oi.ordered_qty ?? 1);
              const qty = existing ? Number(existing.qty || 0) : remaining > 0 ? remaining : 0;
              const rate = Number(oi.rate || 0);
              return {
                order_item_id: String(oi.order_item_id),
                description: String(oi.description || ""),
                hsn: String(oi.hsn || "-"),
                ordered_qty: Number(oi.ordered_qty || 1),
                prev_dispatched_qty: Number(oi.prev_dispatched_qty || 0),
                qty,
                remaining_qty: Math.max(0, remaining - qty),
                unit: String(oi.unit || "Nos"),
                rate,
                approx_value: Math.round(rate * qty * 100) / 100,
                selected: existing ? Number(existing.qty || 0) > 0 : remaining > 0,
              };
            })
          );
        }
      } finally {
        setLoadingOrderItems(false);
      }
    },
    [company?.state]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "ALL") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const [cRes, oRes] = await Promise.all([
        fetch(`/api/challans?${qs.toString()}`, { cache: "no-store", headers: getTabHeaders() }),
        fetch(`/api/finance/orders`, { cache: "no-store", headers: getTabHeaders() }).catch(
          () => null
        ),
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
          void loadOrderItems(initialOrderId);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, initialOrderId, loadOrderItems]);

  useEffect(() => {
    const t = setTimeout(() => void loadData(), 150);
    return () => clearTimeout(t);
  }, [loadData]);

  const resetForm = useCallback(() => {
    setEditingChallanId(null);
    setLinkedOrderId("");
    setConsigneeName("");
    setConsigneeGstin("");
    setDeliveryAddress("");
    setPlaceOfSupply(company?.state || "");
    setPurpose("Material movement for installation");
    setChallanDate(new Date().toISOString().slice(0, 10));
    setTransporter("");
    setVehicleNo("");
    setLrNo("");
    setEwayBill("");
    setTaxableValueOverride("");
    setRemarks("");
    setItems([
      {
        description: "",
        hsn: "84798999",
        qty: 1,
        unit: "Set",
        rate: 0,
        approx_value: 0,
        selected: true,
      },
    ]);
  }, [company?.state]);

  const handleOrderPick = (ordId: string) => {
    setLinkedOrderId(ordId);
    if (!ordId) {
      setItems([
        {
          description: "",
          hsn: "84798999",
          qty: 1,
          unit: "Set",
          rate: 0,
          approx_value: 0,
          selected: true,
        },
      ]);
      return;
    }
    void loadOrderItems(ordId, editingChallanId || undefined);
  };

  const handleOpenEdit = async (ch: any) => {
    setEditingChallanId(ch.id);
    setShowCreate(true);
    setLinkedOrderId(ch.finance_order_id || "");
    setConsigneeName(ch.consignee_name || ch.client_name || "");
    setConsigneeGstin(ch.consignee_gstin || "");
    setDeliveryAddress(ch.delivery_address || "");
    setPlaceOfSupply(ch.place_of_supply || company?.state || "");
    setPurpose(ch.purpose || "Material movement for installation");
    setChallanDate(String(ch.challan_date || ch.created_at || "").slice(0, 10) || new Date().toISOString().slice(0, 10));
    setTransporter(ch.transporter || "");
    setVehicleNo(ch.vehicle_no || "");
    setLrNo(ch.lr_no || "");
    setEwayBill(ch.eway_bill_no || "");
    setTaxableValueOverride(Number(ch.taxable_value || 0) > 0 ? String(ch.taxable_value) : "");
    setRemarks(ch.remarks || "");

    const existingItems = Array.isArray(ch.items) ? ch.items : [];
    if (ch.finance_order_id) {
      await loadOrderItems(ch.finance_order_id, ch.id, existingItems);
    } else if (existingItems.length > 0) {
      setItems(
        existingItems.map((it: any) => ({
          order_item_id: it.order_item_id,
          description: String(it.description || ""),
          hsn: String(it.hsn || "-"),
          qty: Math.max(0.01, Number(it.qty || 1)),
          unit: String(it.unit || "Nos"),
          rate: Number(it.rate || 0),
          approx_value: Number(it.approx_value || 0),
          selected: true,
        }))
      );
    }
  };

  const updateItemRow = (index: number, patch: Partial<EditableChallanItem>) => {
    setItems((prev) =>
      prev.map((row, idx) => {
        if (idx !== index) return row;
        const merged = { ...row, ...patch };
        if (patch.qty !== undefined || patch.rate !== undefined) {
          const qty = Math.max(0, Number(merged.qty || 0));
          const rate = Math.max(0, Number(merged.rate || 0));
          if (rate > 0) {
            merged.approx_value = Math.round(rate * qty * 100) / 100;
          }
          if (merged.ordered_qty !== undefined) {
            const avail = Math.max(0, Number(merged.ordered_qty) - Number(merged.prev_dispatched_qty || 0));
            merged.remaining_qty = Math.max(0, Math.round((avail - qty) * 100) / 100);
          }
        }
        return merged;
      })
    );
  };

  const handleSubmitChallan = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeItems = items.filter((it) => it.selected !== false && Number(it.qty || 0) > 0 && it.description.trim());
    if (activeItems.length === 0) {
      notify.error("Select or enter at least one item with dispatch quantity > 0.");
      return;
    }
    for (const it of activeItems) {
      if (it.ordered_qty !== undefined) {
        const maxAllowed = Math.max(0, Number(it.ordered_qty) - Number(it.prev_dispatched_qty || 0));
        if (Number(it.qty) > maxAllowed + 0.0001) {
          notify.error(`'${it.description}' exceeds remaining balance (${maxAllowed} ${it.unit || ""}).`);
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      const payloadValue =
        taxableValueOverride.trim() !== "" ? Number(taxableValueOverride || 0) : computedItemsTotal;
      const res = await fetch("/api/challans", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          action: editingChallanId ? "update" : "create",
          id: editingChallanId || undefined,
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
          taxable_value: payloadValue,
          remarks,
          items: activeItems.map(({ selected: _sel, ...rest }) => rest),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error || "Failed to save Delivery Challan.");
        return;
      }
      notify.success(
        editingChallanId
          ? `Delivery Challan ${j.challan_no} updated.`
          : `Delivery Challan ${j.challan_no} issued.`
      );
      setShowCreate(false);
      resetForm();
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

  const handleDownloadChallanPdf = async (ch: any) => {
    setExportingPdf(true);
    try {
      const cleanNo = String(ch.challan_no || "DC").replace(/[\/\\:]/g, "-");
      const dateStr = formatIsoToDdMmYyyy(String(ch.challan_date || new Date().toISOString().slice(0, 10)).slice(0, 10));
      const fileName = `Delivery_Challan_${cleanNo}_${dateStr}.pdf`;
      const itemCount = Array.isArray(ch.items) ? ch.items.length : 1;

      if (itemCount <= 12 || !ch.id) {
        setExportTargetChallan(ch);
        await new Promise((r) => setTimeout(r, 60));
        const el = document.getElementById("dc_hidden_export_sheet");
        if (el) {
          notify.info(`Preparing ${fileName}...`, { dedupeKey: `pdf_prep_${fileName}` });
          const ok = await exportElementsToPdf({
            fileName,
            elements: [el],
            onProgress: (msg) => {
              if (msg) notify.info(msg, { dedupeKey: `pdf_stage_${fileName}_${msg.slice(0, 12)}` });
            },
          });
          if (ok) {
            notify.success(`Saved ${fileName} successfully!`, { dedupeKey: `pdf_done_${fileName}` });
          }
          return;
        }
      }

      // Multi-page fallback (>12 items) via server Chromium renderer with Save As picker
      const res = await fetch(`/api/challans?action=pdf&id=${encodeURIComponent(ch.id)}`, {
        method: "GET",
        headers: getTabHeaders(),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        notify.error(j.error || "Failed to generate Delivery Challan PDF.");
        return;
      }
      const blob = await res.blob();
      if (typeof window !== "undefined" && "showSaveFilePicker" in window) {
        try {
          const handle = await (window as any).showSaveFilePicker({
            suggestedName: fileName,
            types: [{ description: "PDF Document (*.pdf)", accept: { "application/pdf": [".pdf"] } }],
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          notify.success(`Saved ${fileName} successfully!`, { dedupeKey: `pdf_done_${fileName}` });
          return;
        } catch (err: any) {
          if (err?.name === "AbortError") return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      notify.success(`Saved ${fileName} successfully!`);
    } finally {
      setExportTargetChallan(null);
      setExportingPdf(false);
    }
  };

  const handleEmailChallan = async (ch: any) => {
    await handleDownloadChallanPdf(ch);
    notify.info(`Challan ${String(ch.challan_no || "DC")} PDF downloaded. Open aMail -> Compose to attach and send.`);
  };

  const cardCls = AVEN_SURFACES.card;
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";

  useEffect(() => {
    if (!previewChallan || typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPreviewChallan(null); };
    const onBack = (e: Event) => { e.preventDefault(); setPreviewChallan(null); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("aven:back-layer", onBack);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("aven:back-layer", onBack);
    };
  }, [previewChallan]);

  return (
    <div data-testid="delivery-challans-workspace" className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-3.5 space-y-3 text-xs">
      <div className={`${cardCls} p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5`}>
        <div>
          <h2 className="text-[15px] font-semibold flex items-center gap-2">
            <Truck className="w-4 h-4" /> Delivery Challans
          </h2>
          <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
            Non-invoice dispatch tracking &amp; Rule 55 A4 PDF export
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="create-challan-btn"
            onClick={() => {
              if (showCreate) {
                setShowCreate(false);
                resetForm();
              } else {
                resetForm();
                setShowCreate(true);
              }
            }}
            className={AVEN_SURFACES.primaryBtn + " h-8"}
          >
            <Plus className="w-3.5 h-3.5" /> New Challan
          </button>
          <ContextualReportMenu
            reportType="challan_register"
            filters={{ search: search.trim() || undefined }}
            isDark={isDark}
            testId="challans-header-overflow"
            label="Challan workspace actions"
            extraItems={[
              {
                id: "refresh",
                label: "Refresh List",
                icon: RefreshCw,
                onClick: () => void loadData(),
              },
            ]}
          />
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
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className={AVEN_SURFACES.select + " w-auto"}
        >
          <option value="ALL">All Statuses</option>
          {["Draft", "Issued", "Dispatched", "Delivered", "Returned", "Cancelled"].map((s) => (
            <option key={s} value={s} className={isDark ? "bg-[#121216]" : "bg-white"}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {/* Create / Edit Form */}
      {showCreate && (
        <form onSubmit={handleSubmitChallan} className={`${cardCls} p-4 space-y-3`}>
          <div className="flex items-center justify-between">
            <h3 className="text-[13.5px] font-semibold">
              {editingChallanId ? "Edit Delivery Challan" : "Issue New Delivery Challan"}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
                resetForm();
              }}
              className="p-1 cursor-pointer"
              title="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>
                Link Customer Order (Loads Ordered / Dispatched / Remaining Qty)
              </label>
              <select
                value={linkedOrderId}
                onChange={(e) => handleOrderPick(e.target.value)}
                className={AVEN_SURFACES.select}
              >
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
              <input
                type="date"
                value={challanDate}
                onChange={(e) => setChallanDate(e.target.value)}
                className={AVEN_SURFACES.input}
                required
              />
            </div>

            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Consignee Name *</label>
              <input
                type="text"
                value={consigneeName}
                onChange={(e) => setConsigneeName(e.target.value)}
                className={AVEN_SURFACES.input}
                required
              />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Consignee GSTIN (If Any)</label>
              <input
                type="text"
                value={consigneeGstin}
                onChange={(e) => setConsigneeGstin(e.target.value.toUpperCase())}
                maxLength={15}
                placeholder="Optional 15-char GSTIN"
                className={AVEN_SURFACES.input}
              />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Movement Purpose</label>
              <select
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className={AVEN_SURFACES.select}
              >
                {[
                  "Material movement for installation",
                  "Job work",
                  "Fabrication or processing",
                  "Returnable material",
                  "Non-supply movement",
                  "Other legally permitted movement",
                ].map((p) => (
                  <option key={p} value={p} className={isDark ? "bg-[#121216]" : "bg-white"}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Delivery / Site Address</label>
              <input
                type="text"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                className={AVEN_SURFACES.input}
              />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Place of Supply</label>
              <input
                type="text"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
                placeholder="State code / State name"
                className={AVEN_SURFACES.input}
              />
            </div>
          </div>

          {/* Multi-Item Dispatch Table */}
          <div className="space-y-1.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[12px]">
                Dispatch Items {loadingOrderItems ? "(Loading order balances...)" : ""}
              </span>
              {!linkedOrderId && (
                <button
                  type="button"
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      {
                        description: "",
                        hsn: "84798999",
                        qty: 1,
                        unit: "Nos",
                        rate: 0,
                        approx_value: 0,
                        selected: true,
                      },
                    ])
                  }
                  className={AVEN_SURFACES.neutralBtn}
                >
                  <Plus className="w-3 h-3" /> Add Line Item
                </button>
              )}
            </div>

            <div className="overflow-x-auto rounded-lg border border-current/15">
              <table className="w-full text-left border-collapse min-w-[680px]">
                <thead>
                  <tr className={`border-b border-current/15 text-[10.5px] ${mutedCls}`}>
                    {linkedOrderId ? <th className="p-2 w-8 text-center">Sel</th> : null}
                    <th className="p-2">Description *</th>
                    <th className="p-2 w-24">HSN/SAC</th>
                    {linkedOrderId ? (
                      <>
                        <th className="p-2 w-20 text-right">Ordered</th>
                        <th className="p-2 w-20 text-right">Prev Disp</th>
                        <th className="p-2 w-20 text-right">Balance</th>
                      </>
                    ) : null}
                    <th className="p-2 w-24 text-right">Dispatch Qty</th>
                    <th className="p-2 w-20">Unit</th>
                    <th className="p-2 w-28 text-right">Approx Value</th>
                    {!linkedOrderId ? <th className="p-2 w-10"></th> : null}
                  </tr>
                </thead>
                <tbody>
                  {items.map((row, idx) => {
                    const maxAllowed =
                      row.ordered_qty !== undefined
                        ? Math.max(0, Number(row.ordered_qty) - Number(row.prev_dispatched_qty || 0))
                        : undefined;
                    return (
                      <tr key={row.order_item_id || idx} className="border-b border-current/10">
                        {linkedOrderId ? (
                          <td className="p-2 text-center">
                            <input
                              type="checkbox"
                              checked={row.selected !== false}
                              onChange={(e) =>
                                updateItemRow(idx, { selected: e.target.checked })
                              }
                            />
                          </td>
                        ) : null}
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={row.description}
                            onChange={(e) => updateItemRow(idx, { description: e.target.value })}
                            placeholder="Material / Equipment description"
                            className={AVEN_SURFACES.input}
                            required={row.selected !== false}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={row.hsn || ""}
                            onChange={(e) => updateItemRow(idx, { hsn: e.target.value })}
                            className={AVEN_SURFACES.input}
                          />
                        </td>
                        {linkedOrderId ? (
                          <>
                            <td className="p-2 text-right font-mono">{row.ordered_qty ?? "-"}</td>
                            <td className="p-2 text-right font-mono">{row.prev_dispatched_qty ?? 0}</td>
                            <td className="p-2 text-right font-mono">
                              {maxAllowed !== undefined ? maxAllowed : "-"}
                            </td>
                          </>
                        ) : null}
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max={maxAllowed !== undefined ? maxAllowed : undefined}
                            value={row.qty}
                            onChange={(e) => updateItemRow(idx, { qty: Number(e.target.value || 0) })}
                            className={AVEN_SURFACES.input + " text-right font-mono"}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={row.unit || "Nos"}
                            onChange={(e) => updateItemRow(idx, { unit: e.target.value })}
                            className={AVEN_SURFACES.input}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.approx_value ?? 0}
                            onChange={(e) =>
                              updateItemRow(idx, { approx_value: Number(e.target.value || 0) })
                            }
                            className={AVEN_SURFACES.input + " text-right font-mono"}
                          />
                        </td>
                        {!linkedOrderId ? (
                          <td className="p-1.5 text-center">
                            {items.length > 1 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setItems((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                                title="Remove row"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>
                Consignment Value (INR)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={taxableValueOverride || computedItemsTotal}
                onChange={(e) => setTaxableValueOverride(e.target.value)}
                className={AVEN_SURFACES.input + " font-mono"}
              />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Transporter</label>
              <input
                type="text"
                value={transporter}
                onChange={(e) => setTransporter(e.target.value)}
                className={AVEN_SURFACES.input}
              />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Vehicle No</label>
              <input
                type="text"
                value={vehicleNo}
                onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                className={AVEN_SURFACES.input}
              />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>LR / E-Way Bill Ref</label>
              <input
                type="text"
                value={lrNo || ewayBill}
                onChange={(e) => {
                  setLrNo(e.target.value);
                  setEwayBill(e.target.value);
                }}
                className={AVEN_SURFACES.input}
              />
            </div>
            <div className="sm:col-span-4">
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Remarks / site handling instructions..."
                className={AVEN_SURFACES.input}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
                resetForm();
              }}
              className={AVEN_SURFACES.neutralBtn}
            >
              Cancel
            </button>
            <button type="submit" disabled={submitting} className={AVEN_SURFACES.primaryBtn}>
              {submitting
                ? "Saving..."
                : editingChallanId
                ? "Update Delivery Challan"
                : "Issue Delivery Challan"}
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
            <div
              key={ch.id}
              className={`${cardCls} p-3.5 flex flex-wrap items-center justify-between gap-3`}
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[13px]">{ch.challan_no}</span>
                  <span className="px-2 py-0.5 rounded-full border border-current/20 text-[10.5px] font-medium">
                    {ch.status}
                  </span>
                  {ch.order_no && (
                    <span className="px-2 py-0.5 rounded border border-current/15 text-[10.5px]">
                      Order {ch.order_no}
                    </span>
                  )}
                </div>
                <div className="text-[12px] font-medium">
                  {ch.consignee_name || ch.client_name} | {ch.purpose}
                </div>
                <div className={`text-[11px] ${mutedCls}`}>
                  Date: {String(ch.challan_date || ch.created_at || "").slice(0, 10)} |{" "}
                  {ch.transporter || "Direct"} {ch.vehicle_no ? `(${ch.vehicle_no})` : ""}
                  {ch.acknowledgment_name ? ` | Ack by: ${ch.acknowledgment_name}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewChallan(ch)}
                  className={AVEN_SURFACES.neutralBtn + " h-8"}
                  title="Preview A4 document"
                >
                  <FileText className="w-3.5 h-3.5" /> Preview
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadChallanPdf(ch)}
                  className={AVEN_SURFACES.primaryBtn + " h-8"}
                  title="Download genuine A4 PDF"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
                <ActionOverflowMenu
                  testId={`challan-row-overflow-${ch.challan_no}`}
                  isDark={isDark}
                  label={`Actions for ${ch.challan_no}`}
                  items={[
                    {
                      id: "edit",
                      label: "Edit Challan",
                      icon: Edit3,
                      hidden: ch.status === "Delivered" || ch.status === "Cancelled",
                      onClick: () => void handleOpenEdit(ch),
                    },
                    {
                      id: "delivered",
                      label: "Mark Delivered",
                      icon: CheckCircle2,
                      hidden: ch.status === "Delivered",
                      onClick: () => void handleAcknowledge(ch),
                    },
                    {
                      id: "email",
                      label: "Download & Email via aMail",
                      icon: Mail,
                      onClick: () => void handleEmailChallan(ch),
                    },
                    {
                      id: "photo",
                      label: "Attach Signed Copy / Photo",
                      icon: Camera,
                      onClick: () => {
                        const inp = document.getElementById(`dc-photo-${ch.id}`) as HTMLInputElement | null;
                        inp?.click();
                      },
                    },
                  ]}
                />
                <input
                  id={`dc-photo-${ch.id}`}
                  type="file"
                  accept="image/*,application/pdf"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => void handleUploadSitePhoto(ch, e.target.files?.[0] || null)}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Offscreen Print Container reusing standard Quotation/PI/TI/PO Save As & Folder workflow */}
      {exportTargetChallan && (
        <div
          id="dc_hidden_export_sheet"
          aria-hidden="true"
          style={{ position: "fixed", left: "-10000px", top: 0, width: "210mm", pointerEvents: "none", zIndex: -1 }}
        >
          <DeliveryChallanDocument challan={exportTargetChallan} company={company} />
        </div>
      )}

      {/* Printable A4 Delivery Challan Modal */}
      {previewChallan && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Delivery Challan PDF Preview"
        >
          <div className="w-full max-w-[220mm] space-y-2 my-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#101014] text-white px-4 py-2.5 rounded-xl no-print">
              <span className="text-xs font-semibold">
                Delivery Challan — {previewChallan.challan_no}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-2.5 py-1 rounded border border-white/25 text-white text-xs font-medium cursor-pointer flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadChallanPdf(previewChallan)}
                  className="px-3 py-1 rounded bg-white text-black text-xs font-semibold cursor-pointer flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> {exportingPdf ? "Generating..." : "Download PDF"}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewChallan(null)}
                  className="p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="overflow-x-auto rounded-lg">
              <DeliveryChallanDocument challan={previewChallan} company={company} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
