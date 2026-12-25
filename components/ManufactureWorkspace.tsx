"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ClipboardCheck,
  Factory,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Truck,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import ContextualReportMenu from "./ContextualReportMenu";

interface ManufactureWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
}

export default function ManufactureWorkspace({ theme }: ManufactureWorkspaceProps) {
  const isDark = theme === "dark";
  const [tab, setTab] = useState<"wo" | "bom" | "qc" | "dispatch" | "install">("wo");
  const [loading, setLoading] = useState(true);
  const [boms, setBoms] = useState<any[]>([]);
  const [workOrders, setWorkOrders] = useState<any[]>([]);
  const [inspections, setInspections] = useState<any[]>([]);
  const [challans, setChallans] = useState<any[]>([]);
  const [installations, setInstallations] = useState<any[]>([]);
  const [storeItems, setStoreItems] = useState<any[]>([]);
  const [mrpResult, setMrpResult] = useState<any>(null);

  const [bomForm, setBomForm] = useState({ finishedItemName: "", componentItemId: "", componentName: "", qtyPerUnit: "1" });
  const [woForm, setWoForm] = useState({ itemName: "", bomId: "", plannedQty: "1", targetDate: "" });
  const [qcForm, setQcForm] = useState({ entityRef: "", result: "Pass", ncrNotes: "", reworkRequired: false });
  const [dcForm, setDcForm] = useState({ clientName: "", challanType: "Delivery", vehicleNo: "", transporter: "" });
  const [instForm, setInstForm] = useState({ clientName: "", equipmentName: "", serialNo: "", warrantyMonths: "12" });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, qRes, sRes] = await Promise.all([
        fetch("/api/manufacture", { cache: "no-store" }),
        fetch("/api/quality-dispatch", { cache: "no-store" }),
        fetch("/api/store", { cache: "no-store" }),
      ]);
      if (mRes.ok) {
        const md = await mRes.json();
        setBoms(md.boms || []);
        setWorkOrders(md.workOrders || []);
      }
      if (qRes.ok) {
        const qd = await qRes.json();
        setInspections(qd.inspections || []);
        setChallans(qd.challans || []);
        setInstallations(qd.installations || []);
      }
      if (sRes.ok) {
        const sd = await sRes.json();
        setStoreItems(sd.items || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const surfaceCls = `rounded-[8px] border ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  return (
    <div className="p-2.5 sm:p-4 max-w-7xl mx-auto space-y-2.5">
      <div className={`rounded-[8px] border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"}`}>
        <div>
          <div className="flex items-center gap-2">
            <Factory className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              aManufacture — BOM, MRP, Work Orders, QC, Dispatch & Installation
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Run BOM material checks, issue store stock to work orders, record shop-floor QC, and generate dispatch & installation handovers.
          </p>
        </div>
        <div className="flex items-center gap-1.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={loadAll}
            className={`h-8 px-3 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
              isDark ? "border-[#373F48] hover:bg-[#232A31]" : "border-[#AAB1BA] hover:bg-[#F4F6F8]"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 inline mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <ContextualReportMenu
            reportType={tab === "dispatch" || tab === "install" ? "dispatch_installation_register" : "production_qc_summary"}
            isDark={isDark}
            testId="amanufacture-report-menu"
            label="Production & QC report actions"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto">
        {(
          [
            { id: "wo", label: `Work Orders (${workOrders.length})` },
            { id: "bom", label: `BOM & MRP (${boms.length})` },
            { id: "qc", label: `Quality Control (${inspections.length})` },
            { id: "dispatch", label: `Dispatch (${challans.length})` },
            { id: "install", label: `Installation (${installations.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`h-8 px-3 rounded-[8px] text-[12px] font-medium whitespace-nowrap border ${
              tab === t.id
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading && workOrders.length === 0 && boms.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading manufacturing records...
        </div>
      ) : tab === "wo" ? (
        <div className={`${surfaceCls} p-4 space-y-3`}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/manufacture", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "create_work_order",
                  ...woForm,
                  plannedQty: Number(woForm.plannedQty || 1),
                }),
              });
              const d = await res.json().catch(() => ({}));
              if (res.ok) {
                toast.success(`Work Order ${d.workOrder?.wo_number || ""} released.`);
                setWoForm({ itemName: "", bomId: "", plannedQty: "1", targetDate: "" });
                await loadAll();
              } else {
                toast.error(d.error || "Unable to create work order.");
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2"
          >
            <input required placeholder="Assembly / Machine Name *" value={woForm.itemName} onChange={(e) => setWoForm({ ...woForm, itemName: e.target.value })} className={`${inputCls} sm:col-span-2`} />
            <select value={woForm.bomId} onChange={(e) => setWoForm({ ...woForm, bomId: e.target.value })} className={inputCls}>
              <option value="">Attach BOM (optional)...</option>
              {boms.map((b) => <option key={b.id} value={b.id}>{b.bom_code} — {b.finished_item_name}</option>)}
            </select>
            <input type="number" placeholder="Planned Qty" value={woForm.plannedQty} onChange={(e) => setWoForm({ ...woForm, plannedQty: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <Plus className="w-3.5 h-3.5 inline mr-1" />
              Release WO
            </button>
          </form>

          <div className="space-y-2">
            {workOrders.map((wo) => (
              <div key={wo.id} className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <div>
                  <span className="font-mono text-[11px] opacity-65 mr-2">{wo.wo_number}</span>
                  <span className="font-semibold">{wo.item_name}</span>
                  <span className="ml-2 text-[11px] opacity-70">Qty {wo.completed_qty}/{wo.planned_qty} · {wo.current_stage || "Queued"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {wo.status !== "Completed" && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await fetch("/api/manufacture", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "log_job_card", workOrderId: wo.id, stageName: "Shop Floor Fabrication", hoursLogged: 2 }),
                          });
                          if (r.ok) { toast.success(`Job card logged for ${wo.wo_number}.`); await loadAll(); }
                        }}
                        className="text-[11px] px-2 py-0.5 rounded border border-black/20 dark:border-white/20 cursor-pointer"
                      >
                        + Job Card
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await fetch("/api/manufacture", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "complete_wo", workOrderId: wo.id }),
                          });
                          if (r.ok) { toast.success(`${wo.wo_number} marked Completed.`); await loadAll(); }
                        }}
                        className="text-[11px] px-2 py-0.5 rounded border border-black/20 dark:border-white/20 font-medium cursor-pointer"
                      >
                        Mark Complete
                      </button>
                    </>
                  )}
                  <span className="text-[11px] px-2 py-0.5 rounded border border-black/15 dark:border-white/15">{wo.status}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === "bom" ? (
        <div className={`${surfaceCls} p-4 space-y-3`}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const selItem = storeItems.find((x) => x.id === bomForm.componentItemId);
              const res = await fetch("/api/manufacture", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "create_bom",
                  finishedItemName: bomForm.finishedItemName,
                  items: [
                    {
                      componentItemId: bomForm.componentItemId || null,
                      componentSku: selItem?.sku || "",
                      componentName: selItem?.name || bomForm.componentName || "Component",
                      qtyPerUnit: Number(bomForm.qtyPerUnit || 1),
                    },
                  ],
                }),
              });
              if (res.ok) {
                toast.success("BOM saved.");
                setBomForm({ finishedItemName: "", componentItemId: "", componentName: "", qtyPerUnit: "1" });
                await loadAll();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2"
          >
            <input required placeholder="Finished Machine / Assembly Name" value={bomForm.finishedItemName} onChange={(e) => setBomForm({ ...bomForm, finishedItemName: e.target.value })} className={inputCls} />
            <select value={bomForm.componentItemId} onChange={(e) => setBomForm({ ...bomForm, componentItemId: e.target.value })} className={inputCls}>
              <option value="">Component Store SKU (optional)...</option>
              {storeItems.map((it) => <option key={it.id} value={it.id}>{it.sku} — {it.name}</option>)}
            </select>
            <input placeholder="Or Component Name" value={bomForm.componentName} onChange={(e) => setBomForm({ ...bomForm, componentName: e.target.value })} className={inputCls} />
            <div className="flex gap-2">
              <input type="number" step="0.001" placeholder="Qty/Unit" value={bomForm.qtyPerUnit} onChange={(e) => setBomForm({ ...bomForm, qtyPerUnit: e.target.value })} className={`${inputCls} w-24`} />
              <button type="submit" className={`flex-1 h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                <Layers className="w-3.5 h-3.5 inline mr-1" />
                Save BOM
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {boms.map((b) => (
              <div key={b.id} className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <div>
                  <span className="font-mono text-[11px] opacity-65 mr-2">{b.bom_code}</span>
                  <span className="font-semibold">{b.finished_item_name}</span> (v{b.version_no})
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch("/api/manufacture", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "run_mrp", bomId: b.id, qty: 1 }),
                    });
                    if (res.ok) setMrpResult(await res.json());
                  }}
                  className="h-7 px-2.5 rounded-[7px] text-[11.5px] font-medium border border-black/20 dark:border-white/20"
                >
                  Run MRP Check
                </button>
              </div>
            ))}
          </div>

          {mrpResult && (
            <div className="p-3 rounded-[10px] border border-black/15 dark:border-white/15 text-[12px] space-y-1">
              <div className="font-semibold">MRP Requirement Result (Shortages: {mrpResult.shortages?.length || 0})</div>
              {(mrpResult.requirements || []).map((r: any, i: number) => (
                <div key={i}>
                  {r.componentName}: Need {r.requiredQty} {r.uom} · Avail {r.availableQty} · Shortage {r.shortageQty}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === "qc" ? (
        <div className={`${surfaceCls} p-4 space-y-3`}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/quality-dispatch", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "create_inspection", ...qcForm }),
              });
              if (res.ok) {
                toast.success("Quality inspection recorded.");
                setQcForm({ entityRef: "", result: "Pass", ncrNotes: "", reworkRequired: false });
                await loadAll();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center"
          >
            <input required placeholder="WO / GRN Reference" value={qcForm.entityRef} onChange={(e) => setQcForm({ ...qcForm, entityRef: e.target.value })} className={inputCls} />
            <select value={qcForm.result} onChange={(e) => setQcForm({ ...qcForm, result: e.target.value })} className={inputCls}>
              <option value="Pass">Pass</option>
              <option value="Conditional">Conditional</option>
              <option value="Fail">Fail (NCR)</option>
            </select>
            <input placeholder="Checklist / NCR Notes" value={qcForm.ncrNotes} onChange={(e) => setQcForm({ ...qcForm, ncrNotes: e.target.value })} className={inputCls} />
            <label className="text-[11.5px] flex items-center gap-1.5 px-1">
              <input type="checkbox" checked={qcForm.reworkRequired} onChange={(e) => setQcForm({ ...qcForm, reworkRequired: e.target.checked })} />
              Rework Required
            </label>
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <ClipboardCheck className="w-3.5 h-3.5 inline mr-1" />
              Record QC
            </button>
          </form>
          {inspections.map((q) => (
            <div key={q.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
              <span><strong>{q.inspection_no}</strong> · {q.entity_ref} ({q.ncr_notes || "OK"})</span>
              <span className="font-semibold">{q.result}</span>
            </div>
          ))}
        </div>
      ) : tab === "dispatch" ? (
        <div className={`${surfaceCls} p-4 space-y-3`}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/quality-dispatch", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "create_challan", ...dcForm }),
              });
              if (res.ok) {
                toast.success("Dispatch Challan issued.");
                setDcForm({ clientName: "", challanType: "Delivery", vehicleNo: "", transporter: "" });
                await loadAll();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2"
          >
            <input required placeholder="Customer / Vendor Name" value={dcForm.clientName} onChange={(e) => setDcForm({ ...dcForm, clientName: e.target.value })} className={inputCls} />
            <select value={dcForm.challanType} onChange={(e) => setDcForm({ ...dcForm, challanType: e.target.value })} className={inputCls}>
              <option value="Delivery">Delivery Challan</option>
              <option value="Job Work">Subcontract Job-Work Challan</option>
            </select>
            <input placeholder="Vehicle / Transporter" value={dcForm.vehicleNo} onChange={(e) => setDcForm({ ...dcForm, vehicleNo: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <Truck className="w-3.5 h-3.5 inline mr-1" />
              Issue Challan
            </button>
          </form>
          {challans.map((c) => (
            <div key={c.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
              <span><strong>{c.challan_no}</strong> ({c.challan_type}) · {c.client_name}</span>
              <span>{c.vehicle_no || c.status}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className={`${surfaceCls} p-4 space-y-3`}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/quality-dispatch", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "create_handover",
                  ...instForm,
                  warrantyMonths: Number(instForm.warrantyMonths || 12),
                }),
              });
              if (res.ok) {
                toast.success("Installation & warranty handover created.");
                setInstForm({ clientName: "", equipmentName: "", serialNo: "", warrantyMonths: "12" });
                await loadAll();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2"
          >
            <input required placeholder="Customer Name" value={instForm.clientName} onChange={(e) => setInstForm({ ...instForm, clientName: e.target.value })} className={inputCls} />
            <input required placeholder="Commissioned Machine / System" value={instForm.equipmentName} onChange={(e) => setInstForm({ ...instForm, equipmentName: e.target.value })} className={inputCls} />
            <input placeholder="Serial No (optional)" value={instForm.serialNo} onChange={(e) => setInstForm({ ...instForm, serialNo: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <Wrench className="w-3.5 h-3.5 inline mr-1" />
              Complete Handover
            </button>
          </form>
          {installations.map((i) => (
            <div key={i.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap justify-between items-center gap-2">
              <span><strong>{i.handover_no}</strong> · {i.client_name} · {i.warranty_months}m warranty</span>
              <div className="flex items-center gap-2">
                <span>{i.status}</span>
                <button
                  type="button"
                  onClick={async () => {
                    const r = await fetch("/api/serials", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        itemName: i.client_name ? `${i.handover_no} System` : i.handover_no,
                        projectId: i.project_id || null,
                        financeOrderId: i.finance_order_id || null,
                        warrantyMonths: Number(i.warranty_months || 12),
                      }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (r.ok) toast.success(`Serial ${d.serial?.serial_no} & QR registered.`);
                    else toast.error(d.error || "Could not generate QR serial.");
                  }}
                  className="text-[11px] px-2 py-0.5 rounded border border-current/20 cursor-pointer"
                >
                  Generate Serial QR
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
