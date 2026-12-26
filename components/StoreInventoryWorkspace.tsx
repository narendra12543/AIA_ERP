"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Loader2,
  PackagePlus,
  RefreshCw,
  Warehouse,
} from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import ContextualReportMenu from "./ContextualReportMenu";

interface StoreInventoryWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
}

export default function StoreInventoryWorkspace({
  theme,
  currentUser,
}: StoreInventoryWorkspaceProps) {
  const isDark = theme === "dark";
  const canManage = isCanonicalAdminSubject(currentUser) || hasPermission(currentUser, "store.manage");

  const [tab, setTab] = useState<"balances" | "items" | "movements" | "reservations" | "warehouses">("balances");
  const [loading, setLoading] = useState(true);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [balances, setBalances] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [reservations, setReservations] = useState<any[]>([]);
  const [resForm, setResForm] = useState({ itemId: "", warehouseId: "wh_main", qty: "1", notes: "" });
  const [lowStockAlerts, setLowStockAlerts] = useState<any[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [whFilter, setWhFilter] = useState("");

  // Forms
  const [showItemForm, setShowItemForm] = useState(false);
  const [itemForm, setItemForm] = useState({
    sku: "",
    name: "",
    category: "Raw Material",
    hsnSac: "",
    uom: "Nos",
    itemType: "Raw Material",
    reorderLevel: "5",
    standardCost: "0",
  });

  const [showMoveForm, setShowMoveForm] = useState(false);
  const [moveForm, setMoveForm] = useState({
    itemId: "",
    warehouseId: "wh_main",
    toWarehouseId: "",
    movementType: "Opening",
    qty: "1",
    unitCost: "0",
    financeOrderId: "",
    serialNumbers: "",
    notes: "",
  });

  const [whForm, setWhForm] = useState({ code: "", name: "", city: "", state: "" });
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (searchQ.trim()) qs.set("q", searchQ.trim());
      if (whFilter) qs.set("warehouseId", whFilter);
      const res = await fetch(`/api/store?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setWarehouses(d.warehouses || []);
        setItems(d.items || []);
        setBalances(d.balances || []);
        setMovements(d.movements || []);
        setReservations(d.reservations || []);
        setLowStockAlerts(d.lowStockAlerts || []);
        if (!moveForm.itemId && d.items?.[0]?.id) {
          setMoveForm((p) => ({ ...p, itemId: d.items[0].id }));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [searchQ, whFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "upsert_item", ...itemForm }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error || "Unable to save item.");
        return;
      }
      toast.success(`Item ${d.item?.sku || itemForm.sku} saved.`);
      setShowItemForm(false);
      setItemForm({
        sku: "",
        name: "",
        category: "Raw Material",
        hsnSac: "",
        uom: "Nos",
        itemType: "Raw Material",
        reorderLevel: "5",
        standardCost: "0",
      });
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "stock_movement",
          ...moveForm,
          qty: Number(moveForm.qty || 0),
          unitCost: Number(moveForm.unitCost || 0),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error || "Unable to post stock movement.");
        return;
      }
      toast.success(d.message || "Stock ledger updated.");
      setShowMoveForm(false);
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleAddWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "upsert_warehouse", ...whForm }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error || "Unable to save warehouse.");
        return;
      }
      toast.success("Warehouse added.");
      setWhForm({ code: "", name: "", city: "", state: "" });
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const surfaceCls = `rounded-[8px] border ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  return (
    <div className="px-[10px] py-2 sm:px-3.5 sm:py-2.5 md:px-4 max-w-7xl mx-auto space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1">
        <div className="flex items-center gap-2 min-w-0">
          <Boxes className="w-4 h-4 shrink-0" />
          <h2 className="text-[15px] sm:text-[16px] font-semibold tracking-tight truncate">
            aStore — Inventory &amp; Stock
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search SKU or item..."
            className={`${inputCls} w-36 sm:w-44 h-[32px]`}
          />
          <ContextualReportMenu
            reportType={tab === "reservations" ? "inventory_reservations_serials" : "stock_valuation"}
            filters={{ search: searchQ.trim() || undefined }}
            isDark={isDark}
            testId="astore-report-menu"
            label="Inventory report actions"
          />
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setShowItemForm((p) => !p)}
                className={`inline-flex items-center gap-1.5 h-[32px] px-2.5 rounded-[6px] text-[12px] font-medium border cursor-pointer ${
                  isDark ? "bg-[#232A31] border-[#373F48] hover:bg-[#2B333B]" : "bg-[#FFFFFF] border-[#AAB1BA] hover:bg-[#F4F6F8]"
                }`}
              >
                <PackagePlus className="w-3.5 h-3.5" />
                <span>Add Item</span>
              </button>
              <button
                type="button"
                onClick={() => setShowMoveForm((p) => !p)}
                className={`inline-flex items-center gap-1.5 h-[32px] px-2.5 rounded-[6px] text-[12px] font-medium cursor-pointer ${
                  isDark ? "bg-[#E7EDF2] text-[#111418]" : "bg-[#080808] text-white"
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Stock Entry</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={loadData}
            className={`h-[32px] w-[32px] inline-flex items-center justify-center rounded-[6px] border cursor-pointer ${
              isDark ? "bg-[#232A31] border-[#373F48] hover:bg-[#2B333B]" : "bg-[#FFFFFF] border-[#AAB1BA] hover:bg-[#F4F6F8]"
            }`}
            title="Refresh Inventory"
            aria-label="Refresh Inventory"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {lowStockAlerts.length > 0 && (
        <div className={`${surfaceCls} p-3 flex items-center gap-2.5 text-[12.5px]`}>
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
          <span>
            <strong>{lowStockAlerts.length} low-stock alert(s):</strong>{" "}
            {lowStockAlerts.slice(0, 4).map((a) => `${a.sku} (${a.total_on_hand}/${a.reorder_level})`).join(", ")}
          </span>
        </div>
      )}

      {showItemForm && canManage && (
        <form onSubmit={handleSaveItem} className={`${surfaceCls} p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5`}>
          <input
            required
            placeholder="SKU (e.g. CONV-MTR-2HP)"
            value={itemForm.sku}
            onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })}
            className={inputCls}
          />
          <input
            required
            placeholder="Item Name"
            value={itemForm.name}
            onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
            className={`${inputCls} sm:col-span-2`}
          />
          <select
            value={itemForm.itemType}
            onChange={(e) => setItemForm({ ...itemForm, itemType: e.target.value })}
            className={inputCls}
          >
            <option value="Raw Material">Raw Material</option>
            <option value="Finished Good">Finished Good</option>
            <option value="Consumable">Consumable</option>
            <option value="Service">Service</option>
          </select>
          <input
            placeholder="Category"
            value={itemForm.category}
            onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}
            className={inputCls}
          />
          <input
            placeholder="HSN / SAC Code"
            value={itemForm.hsnSac}
            onChange={(e) => setItemForm({ ...itemForm, hsnSac: e.target.value })}
            className={inputCls}
          />
          <input
            placeholder="UoM (Nos, Kg, Mtr)"
            value={itemForm.uom}
            onChange={(e) => setItemForm({ ...itemForm, uom: e.target.value })}
            className={inputCls}
          />
          <input
            type="number"
            placeholder="Reorder Level"
            value={itemForm.reorderLevel}
            onChange={(e) => setItemForm({ ...itemForm, reorderLevel: e.target.value })}
            className={inputCls}
          />
          <div className="flex gap-2">
            <input
              type="number"
              placeholder="Std Cost ₹"
              value={itemForm.standardCost}
              onChange={(e) => setItemForm({ ...itemForm, standardCost: e.target.value })}
              className={`${inputCls} flex-1 min-w-0`}
            />
            <button
              type="submit"
              disabled={saving}
              className={`h-8 px-3 rounded-[8px] text-[12px] font-medium shrink-0 ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              {saving ? "..." : "Save"}
            </button>
          </div>
        </form>
      )}

      {showMoveForm && canManage && (
        <form onSubmit={handleMovement} className={`${surfaceCls} p-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5`}>
          <select
            required
            value={moveForm.itemId}
            onChange={(e) => setMoveForm({ ...moveForm, itemId: e.target.value })}
            className={inputCls}
          >
            <option value="">Select Item...</option>
            {items.map((it) => (
              <option key={it.id} value={it.id}>
                {it.sku} — {it.name} ({it.uom})
              </option>
            ))}
          </select>
          <select
            value={moveForm.warehouseId}
            onChange={(e) => setMoveForm({ ...moveForm, warehouseId: e.target.value })}
            className={inputCls}
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.code})
              </option>
            ))}
          </select>
          <select
            value={moveForm.movementType}
            onChange={(e) => setMoveForm({ ...moveForm, movementType: e.target.value })}
            className={inputCls}
          >
            <option value="Opening">Opening Stock</option>
            <option value="Order Issue">Issue Against Customer Order (-)</option>
            <option value="Order Return">Return From Customer Order (+)</option>
            <option value="Production Issue">Production Issue (-)</option>
            <option value="Finished Receipt">Finished Goods Receipt (+)</option>
            <option value="Transfer Out">Warehouse Transfer</option>
            <option value="Adjustment">Stock Adjustment (Controlled)</option>
          </select>
          {(moveForm.movementType === "Order Issue" || moveForm.movementType === "Order Return") && (
            <input
              placeholder="Customer Order ID / Ref (Optional)"
              value={moveForm.financeOrderId}
              onChange={(e) => setMoveForm({ ...moveForm, financeOrderId: e.target.value })}
              className={inputCls}
            />
          )}
          <input
            placeholder="Serial Numbers (comma separated)"
            value={moveForm.serialNumbers}
            onChange={(e) => setMoveForm({ ...moveForm, serialNumbers: e.target.value })}
            className={inputCls}
          />
          {moveForm.movementType === "Transfer Out" && (
            <select
              required
              value={moveForm.toWarehouseId}
              onChange={(e) => setMoveForm({ ...moveForm, toWarehouseId: e.target.value })}
              className={inputCls}
            >
              <option value="">Destination Warehouse...</option>
              {warehouses
                .filter((w) => w.id !== moveForm.warehouseId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
          )}
          <input
            type="number"
            step="0.001"
            required
            placeholder="Quantity"
            value={moveForm.qty}
            onChange={(e) => setMoveForm({ ...moveForm, qty: e.target.value })}
            className={inputCls}
          />
          <input
            type="number"
            step="0.01"
            placeholder="Unit Cost ₹"
            value={moveForm.unitCost}
            onChange={(e) => setMoveForm({ ...moveForm, unitCost: e.target.value })}
            className={inputCls}
          />
          <div className="flex gap-2">
            <input
              placeholder="Notes / Ref"
              value={moveForm.notes}
              onChange={(e) => setMoveForm({ ...moveForm, notes: e.target.value })}
              className={`${inputCls} flex-1 min-w-0`}
            />
            <button
              type="submit"
              disabled={saving}
              className={`h-8 px-3 rounded-[8px] text-[12px] font-medium shrink-0 ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              Post
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-0.5">
          {(["balances", "items", "movements", "reservations", "warehouses"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`h-8 px-3 rounded-[8px] text-[12px] font-medium capitalize border whitespace-nowrap shrink-0 cursor-pointer ${
                tab === t
                  ? isDark
                    ? "bg-white text-[#080808] border-white"
                    : "bg-[#080808] text-white border-[#080808]"
                  : isDark
                  ? "border-white/12 hover:bg-white/10"
                  : "border-black/10 hover:bg-black/5"
              }`}
            >
              {t === "balances"
                ? `Balances (${balances.length})`
                : t === "items"
                ? `Items (${items.length})`
                : t === "movements"
                ? `Ledger (${movements.length})`
                : t === "reservations"
                ? `Reservations (${reservations.length})`
                : `Warehouses (${warehouses.length})`}
            </button>
          ))}
        </div>
        {tab === "balances" && warehouses.length > 0 && (
          <select value={whFilter} onChange={(e) => setWhFilter(e.target.value)} className={inputCls}>
            <option value="">All Warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading && items.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading store inventory...
        </div>
      ) : tab === "balances" ? (
        <div className={`${surfaceCls} overflow-x-auto`}>
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 text-left opacity-65">
                <th className="p-3">SKU</th>
                <th className="p-3">Item</th>
                <th className="p-3">Warehouse</th>
                <th className="p-3 text-right">On Hand</th>
                <th className="p-3 text-right">Available</th>
                <th className="p-3 text-right">Avg Cost</th>
              </tr>
            </thead>
            <tbody>
              {balances.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center opacity-60">
                    No stock balances recorded yet.
                  </td>
                </tr>
              ) : (
                balances.map((b) => (
                  <tr key={b.id} className="border-b border-black/5 dark:border-white/5">
                    <td className="p-3 font-mono text-[11.5px]">{b.sku}</td>
                    <td className="p-3 font-medium">{b.item_name}</td>
                    <td className="p-3">{b.warehouse_name}</td>
                    <td className="p-3 text-right tabular-nums">
                      {Number(b.quantity_on_hand)} {b.uom}
                    </td>
                    <td className="p-3 text-right tabular-nums">{Number(b.available_qty)}</td>
                    <td className="p-3 text-right tabular-nums">₹{Number(b.avg_unit_cost).toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : tab === "items" ? (
        <div className={`${surfaceCls} overflow-x-auto`}>
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 text-left opacity-65">
                <th className="p-3">SKU</th>
                <th className="p-3">Name</th>
                <th className="p-3">Type</th>
                <th className="p-3">UoM</th>
                <th className="p-3 text-right">Reorder</th>
                <th className="p-3 text-right">Std Cost</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} className="border-b border-black/5 dark:border-white/5">
                  <td className="p-3 font-mono text-[11.5px]">{it.sku}</td>
                  <td className="p-3 font-medium">{it.name}</td>
                  <td className="p-3">{it.item_type}</td>
                  <td className="p-3">{it.uom}</td>
                  <td className="p-3 text-right tabular-nums">{Number(it.reorder_level)}</td>
                  <td className="p-3 text-right tabular-nums">₹{Number(it.standard_cost).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === "movements" ? (
        <div className={`${surfaceCls} overflow-x-auto`}>
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 text-left opacity-65">
                <th className="p-3">Type</th>
                <th className="p-3">Item</th>
                <th className="p-3">Warehouse</th>
                <th className="p-3 text-right">Qty Delta</th>
                <th className="p-3">Reference</th>
                <th className="p-3">Date</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id} className="border-b border-black/5 dark:border-white/5">
                  <td className="p-3 font-medium">{m.movement_type}</td>
                  <td className="p-3">{m.sku} — {m.item_name}</td>
                  <td className="p-3">{m.warehouse_name}</td>
                  <td className="p-3 text-right font-mono tabular-nums">
                    {Number(m.qty_delta) > 0 ? `+${Number(m.qty_delta)}` : Number(m.qty_delta)} {m.uom}
                  </td>
                  <td className="p-3">{m.reference_no || m.notes || "-"}</td>
                  <td className="p-3 text-[11px] opacity-65">{new Date(m.created_at).toLocaleString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === "reservations" ? (
        <div className="space-y-3">
          {canManage && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSaving(true);
                try {
                  const r = await fetch("/api/store", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "reserve_stock", ...resForm, qty: Number(resForm.qty || 1) }),
                  });
                  const j = await r.json().catch(() => ({}));
                  if (r.ok) {
                    toast.success(j.shortageQty > 0 ? `Reserved ${j.reservedQty}; Shortage ${j.shortageQty} alerted.` : `Reserved ${j.reservedQty} units.`);
                    setResForm({ itemId: "", warehouseId: warehouses[0]?.id || "wh_main", qty: "1", notes: "" });
                    await loadData();
                  } else {
                    toast.error(j.error || "Reservation failed.");
                  }
                } finally {
                  setSaving(false);
                }
              }}
              className={`${surfaceCls} p-4 grid grid-cols-1 sm:grid-cols-4 gap-2`}
            >
              <select required value={resForm.itemId} onChange={(e) => setResForm({ ...resForm, itemId: e.target.value })} className={inputCls}>
                <option value="">Select Item to Reserve...</option>
                {items.map((it) => <option key={it.id} value={it.id}>{it.sku} — {it.name}</option>)}
              </select>
              <select value={resForm.warehouseId} onChange={(e) => setResForm({ ...resForm, warehouseId: e.target.value })} className={inputCls}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <input type="number" step="0.001" required placeholder="Qty" value={resForm.qty} onChange={(e) => setResForm({ ...resForm, qty: e.target.value })} className={inputCls} />
              <div className="flex gap-2">
                <input placeholder="Order / Project Note" value={resForm.notes} onChange={(e) => setResForm({ ...resForm, notes: e.target.value })} className={`${inputCls} flex-1 min-w-0`} />
                <button type="submit" disabled={saving} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium shrink-0 ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Reserve</button>
              </div>
            </form>
          )}
          <div className={`${surfaceCls} p-3 space-y-1.5`}>
            {reservations.length === 0 ? (
              <div className="text-[12.5px] opacity-60 py-6 text-center">No active stock reservations.</div>
            ) : (
              reservations.map((r) => (
                <div key={r.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="font-semibold">{r.sku} — {r.item_name}</span> · Reserved: <b>{Number(r.reserved_qty)}</b> {r.uom}
                    {r.notes && <span className="opacity-65 ml-2">({r.notes})</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] px-2 py-0.5 rounded border border-current/15">{r.status}</span>
                    {canManage && r.status !== "Released" && (
                      <button
                        type="button"
                        onClick={async () => {
                          const resp = await fetch("/api/store", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "release_reservation", reservationId: r.id }),
                          });
                          if (resp.ok) { toast.success("Reservation released."); await loadData(); }
                        }}
                        className="text-[11px] px-2 py-0.5 rounded border border-current/20 cursor-pointer"
                      >
                        Release
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {canManage && (
            <form onSubmit={handleAddWarehouse} className={`${surfaceCls} p-4 grid grid-cols-1 sm:grid-cols-5 gap-2`}>
              <input
                required
                placeholder="Code (e.g. SITE-WH)"
                value={whForm.code}
                onChange={(e) => setWhForm({ ...whForm, code: e.target.value })}
                className={inputCls}
              />
              <input
                required
                placeholder="Warehouse Name"
                value={whForm.name}
                onChange={(e) => setWhForm({ ...whForm, name: e.target.value })}
                className={`${inputCls} sm:col-span-2`}
              />
              <input
                placeholder="City"
                value={whForm.city}
                onChange={(e) => setWhForm({ ...whForm, city: e.target.value })}
                className={inputCls}
              />
              <button
                type="submit"
                disabled={saving}
                className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${
                  isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                }`}
              >
                Add Warehouse
              </button>
            </form>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {warehouses.map((w) => (
              <div key={w.id} className={`${surfaceCls} p-4 space-y-1`}>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[13.5px] flex items-center gap-1.5">
                    <Warehouse className="w-4 h-4" />
                    {w.name}
                  </span>
                  <span className="text-[10.5px] font-mono opacity-65">{w.code}</span>
                </div>
                <div className="text-[12px] opacity-65">{[w.address, w.city, w.state].filter(Boolean).join(", ") || "Active Warehouse"}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
