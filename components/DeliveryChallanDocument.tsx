"use client";

import React from "react";
import type { CompanyInfo } from "../lib/types";
import { formatIsoToDdMmYyyy, inr } from "../lib/vba-engine";
import { formatLegalBranding } from "../lib/branding";
import {
  normalizeChallanItems,
  resolveChallanConsignor,
  type DeliveryChallanLineItem,
  type DeliveryChallanRecord,
} from "../lib/challan-document";

export type { DeliveryChallanLineItem, DeliveryChallanRecord };

export default function DeliveryChallanDocument({
  challan,
  company,
}: {
  challan: DeliveryChallanRecord;
  company: Partial<CompanyInfo>;
}) {
  const consignor = resolveChallanConsignor(challan, company);
  const items = normalizeChallanItems(challan);
  const itemsApproxSum = items.reduce((acc, it) => acc + Number(it.approx_value || 0), 0);
  const taxableValue =
    Number(challan.taxable_value || 0) > 0 ? Number(challan.taxable_value) : itemsApproxSum;
  const taxRefAmount = Number(challan.tax_amount || 0);
  const totalConsignmentValue = taxableValue + taxRefAmount;
  const rawDate =
    String(challan.challan_date || challan.created_at || "").slice(0, 10) ||
    new Date().toISOString().slice(0, 10);
  const formattedDate = formatIsoToDdMmYyyy(rawDate);
  const brandingTag = formatLegalBranding(consignor.tagline);

  return (
    <div
      id="export_challan_sheet"
      className="a4-sheet bg-white text-black mx-auto shadow-md"
      style={{
        width: "210mm",
        minHeight: "297mm",
        padding: "8mm 10mm",
        boxSizing: "border-box",
        background: "#ffffff",
        color: "#000000",
        fontFamily: "Inter, 'Segoe UI', Arial, sans-serif",
      }}
    >
      {/* Main Document Title - Above Box matching PurchaseOrder standard */}
      <div
        style={{
          textAlign: "center",
          fontWeight: 900,
          fontSize: "14px",
          letterSpacing: "1px",
          color: "#000000",
          textTransform: "uppercase",
          marginBottom: "2px",
        }}
      >
        DELIVERY CHALLAN
      </div>
      <div
        style={{
          textAlign: "center",
          fontWeight: 700,
          fontSize: "8.5px",
          letterSpacing: "0.4px",
          color: "#333333",
          marginBottom: "6px",
        }}
      >
        (Issued under Rule 55 of CGST Rules, 2017 - Non-Invoice Material Movement)
      </div>

      <div
        style={{
          border: "1px solid #000000",
          width: "100%",
          boxSizing: "border-box",
          background: "#ffffff",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Header Row */}
        <div style={{ display: "flex", flexDirection: "row", borderBottom: "1px solid #000000" }}>
          <div
            style={{
              flex: 1,
              padding: "6px 10px",
              borderRight: "1px solid #000000",
              fontSize: "8.5px",
              lineHeight: 1.35,
              display: "flex",
              gap: "8px",
              alignItems: "flex-start",
            }}
          >
            {consignor.logoUrl ? (
              <img
                src={consignor.logoUrl}
                alt={consignor.name}
                style={{ width: "36px", height: "36px", objectFit: "contain", flexShrink: 0 }}
              />
            ) : null}
            <div style={{ minWidth: 0 }}>
              <span
                style={{
                  fontSize: "7.5px",
                  fontWeight: "bold",
                  textTransform: "uppercase",
                  color: "#444",
                  display: "block",
                }}
              >
                CONSIGNOR (ISSUED BY):
              </span>
              <div style={{ fontWeight: 900, fontSize: "11px", textTransform: "uppercase" }}>
                {consignor.name}
              </div>
              {brandingTag ? (
                <div style={{ fontWeight: 700, fontSize: "8.5px", color: "#222" }}>
                  {brandingTag}
                </div>
              ) : null}
              {consignor.address ? <div>{consignor.address}</div> : null}
              <div>
                {consignor.phone ? `Phone: ${consignor.phone}` : ""}
                {consignor.phone && consignor.email ? " | " : ""}
                {consignor.email ? `Email: ${consignor.email}` : ""}
              </div>
              <div>
                {consignor.gstin ? (
                  <>
                    GSTIN: <span style={{ fontFamily: "monospace" }}>{consignor.gstin}</span>
                  </>
                ) : null}
                {consignor.pan ? (
                  <>
                    {consignor.gstin ? " | " : ""}PAN:{" "}
                    <span style={{ fontFamily: "monospace" }}>{consignor.pan}</span>
                  </>
                ) : null}
                {consignor.state
                  ? `${consignor.gstin || consignor.pan ? " | " : ""}State: ${consignor.state}`
                  : ""}
              </div>
            </div>
          </div>

          <div style={{ width: "195px", fontSize: "8.5px", fontWeight: 600 }}>
            <div style={{ padding: "5px 8px", borderBottom: "1px solid #000000" }}>
              <span style={{ fontSize: "7.5px", display: "block", color: "#444" }}>
                CHALLAN NUMBER
              </span>
              <strong style={{ fontSize: "10px", fontFamily: "monospace" }}>
                {challan.challan_no || "DC-DRAFT"}
              </strong>
            </div>
            <div style={{ padding: "5px 8px", borderBottom: "1px solid #000000" }}>
              <span style={{ fontSize: "7.5px", display: "block", color: "#444" }}>
                CHALLAN DATE &amp; STATUS
              </span>
              <strong style={{ fontSize: "9.5px", fontFamily: "monospace" }}>
                {formattedDate} ({challan.status || "Issued"})
              </strong>
            </div>
            <div style={{ padding: "5px 8px" }}>
              <span style={{ fontSize: "7.5px", display: "block", color: "#444" }}>
                ORDER / INVOICE REF
              </span>
              <strong style={{ fontSize: "9px", fontFamily: "monospace" }}>
                {challan.order_no || challan.invoice_no || "Independent Movement"}
              </strong>
            </div>
          </div>
        </div>

        {/* Consignee & Transport Details */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            borderBottom: "1px solid #000000",
            background: "#ffffff",
          }}
        >
          <div
            style={{
              flex: 1,
              padding: "7px 10px",
              borderRight: "1px solid #000000",
              fontSize: "8.8px",
              lineHeight: 1.4,
            }}
          >
            <span
              style={{
                fontSize: "8px",
                fontWeight: "bold",
                textTransform: "uppercase",
                color: "#111111",
                letterSpacing: "0.2px",
                display: "block",
              }}
            >
              CONSIGNEE (DELIVER TO):
            </span>
            <div style={{ fontWeight: 800, fontSize: "10px", marginTop: "2px", color: "#000000" }}>
              {challan.consignee_name || challan.client_name || "Consignee Name"}
            </div>
            <div style={{ color: "#111111", marginTop: "1.5px" }}>
              Address: {challan.delivery_address || "-"}
            </div>
            <div style={{ color: "#111111", marginTop: "1.5px" }}>
              GSTIN:{" "}
              <span style={{ fontFamily: "monospace" }}>
                {challan.consignee_gstin || "Unregistered / B2C"}
              </span>{" "}
              | Place of Supply: {challan.place_of_supply || "-"}
            </div>
          </div>
          <div style={{ width: "235px", padding: "7px 10px", fontSize: "8.5px", lineHeight: 1.45 }}>
            <span
              style={{
                fontSize: "8px",
                fontWeight: "bold",
                textTransform: "uppercase",
                color: "#111111",
                display: "block",
              }}
            >
              DISPATCH &amp; TRANSPORT:
            </span>
            <div>
              <strong>Purpose:</strong> {challan.purpose || "Material movement for installation"}
            </div>
            <div>
              <strong>Transporter:</strong> {challan.transporter || "Direct / Self"}
            </div>
            <div>
              <strong>Vehicle No:</strong>{" "}
              <span style={{ fontFamily: "monospace" }}>{challan.vehicle_no || "-"}</span>
            </div>
            <div>
              <strong>LR / E-Way Ref:</strong>{" "}
              <span style={{ fontFamily: "monospace" }}>
                {[challan.lr_no, challan.eway_bill_no].filter(Boolean).join(" / ") || "-"}
              </span>
            </div>
          </div>
        </div>

        {/* Items Table */}
        <table
          style={{
            fontSize: "8.5px",
            borderCollapse: "collapse",
            width: "100%",
            boxSizing: "border-box",
            border: "none",
          }}
        >
          <thead>
            <tr
              style={{
                background: "#000000",
                color: "#ffffff",
                fontWeight: "bold",
                textAlign: "center",
                fontSize: "7.8px",
                height: "22px",
              }}
            >
              <th
                style={{
                  width: "26px",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "22px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  #
                </div>
              </th>
              <th
                style={{
                  textAlign: "left",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    minHeight: "22px",
                    padding: "0 8px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  Item Description
                </div>
              </th>
              <th
                style={{
                  width: "62px",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "22px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  HSN/SAC
                </div>
              </th>
              <th
                style={{
                  width: "52px",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "22px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  Ordered
                </div>
              </th>
              <th
                style={{
                  width: "58px",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "22px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  Prev Disp.
                </div>
              </th>
              <th
                style={{
                  width: "56px",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "22px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  Dispatch
                </div>
              </th>
              <th
                style={{
                  width: "52px",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "22px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  Balance
                </div>
              </th>
              <th
                style={{
                  width: "38px",
                  padding: 0,
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "22px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  Unit
                </div>
              </th>
              <th
                style={{
                  width: "78px",
                  textAlign: "right",
                  padding: 0,
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                  height: "22px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "flex-end",
                    minHeight: "22px",
                    padding: "0 6px",
                    color: "#ffffff",
                    fontWeight: "bold",
                  }}
                >
                  Approx Value
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, idx) => (
              <tr key={idx}>
                <td
                  style={{
                    textAlign: "center",
                    fontWeight: "bold",
                    padding: "4px 2px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "24px",
                    }}
                  >
                    {idx + 1}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "left",
                    padding: "4px 8px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      minHeight: "24px",
                      fontWeight: "bold",
                      fontSize: "8.8px",
                      lineHeight: 1.3,
                    }}
                  >
                    {it.description}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "center",
                    fontFamily: "monospace",
                    padding: "4px 2px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "24px",
                    }}
                  >
                    {it.hsn || "-"}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "center",
                    fontFamily: "monospace",
                    padding: "4px 2px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "24px",
                    }}
                  >
                    {it.ordered_qty !== undefined ? it.ordered_qty : "-"}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "center",
                    fontFamily: "monospace",
                    padding: "4px 2px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "24px",
                    }}
                  >
                    {it.ordered_qty !== undefined ? Number(it.prev_dispatched_qty || 0) : "-"}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "center",
                    fontWeight: "bold",
                    fontFamily: "monospace",
                    padding: "4px 2px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "24px",
                    }}
                  >
                    {it.qty}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "center",
                    fontFamily: "monospace",
                    padding: "4px 2px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "24px",
                    }}
                  >
                    {it.remaining_qty !== undefined ? it.remaining_qty : "-"}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "center",
                    padding: "4px 2px",
                    borderRight: "1px solid #000000",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "24px",
                    }}
                  >
                    {it.unit || "Nos"}
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "right",
                    fontFamily: "monospace",
                    fontWeight: "bold",
                    padding: "4px 6px",
                    borderBottom: "1px solid #000000",
                    verticalAlign: "middle",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "flex-end",
                      minHeight: "24px",
                    }}
                  >
                    {it.approx_value ? inr.format(it.approx_value) : "-"}
                  </div>
                </td>
              </tr>
            ))}
            <tr style={{ fontWeight: "bold", background: "#ffffff" }}>
              <td
                colSpan={5}
                style={{
                  textAlign: "left",
                  padding: "4.5px 8px",
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                }}
              >
                Total Dispatch Quantity / Consignment Subtotal
              </td>
              <td
                style={{
                  textAlign: "center",
                  fontFamily: "monospace",
                  padding: "4.5px 2px",
                  borderRight: "1px solid #000000",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                }}
              >
                {items.reduce((s, it) => s + Number(it.qty || 0), 0)}
              </td>
              <td
                colSpan={2}
                style={{ borderRight: "1px solid #000000", borderBottom: "1px solid #000000" }}
              ></td>
              <td
                style={{
                  textAlign: "right",
                  fontFamily: "monospace",
                  padding: "4.5px 6px",
                  borderBottom: "1px solid #000000",
                  verticalAlign: "middle",
                }}
              >
                {inr.format(taxableValue)}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Declaration & Consignment Value Summary */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            borderBottom: "1px solid #000000",
            boxSizing: "border-box",
          }}
        >
          <div
            style={{
              flex: 1,
              padding: "6px 10px",
              borderRight: "1px solid #000000",
              fontSize: "8px",
              lineHeight: 1.4,
            }}
          >
            <strong
              style={{
                fontSize: "8px",
                textTransform: "uppercase",
                color: "#222",
                display: "block",
                marginBottom: "2px",
              }}
            >
              STATUTORY DECLARATION &amp; REMARKS:
            </strong>
            <div>1. Movement is not by way of sale unless covered under a linked Tax Invoice.</div>
            <div>2. Not a Tax Invoice; no Input Tax Credit can be claimed on this Delivery Challan.</div>
            {challan.remarks ? (
              <div style={{ marginTop: "3px" }}>
                <strong>Remarks:</strong> {challan.remarks}
              </div>
            ) : null}
          </div>
          <div style={{ width: "250px", fontSize: "8.5px" }}>
            <table style={{ width: "100%", fontSize: "8.5px", borderCollapse: "collapse" }}>
              <tbody>
                <tr style={{ borderBottom: "1px solid #000000" }}>
                  <td style={{ padding: "4px 8px" }}>Consignment Taxable Value</td>
                  <td style={{ textAlign: "right", fontFamily: "monospace", padding: "4px 8px" }}>
                    {inr.format(taxableValue)}
                  </td>
                </tr>
                <tr style={{ borderBottom: "1px solid #000000" }}>
                  <td style={{ padding: "4px 8px" }}>GST Reference (Non-Taxable DC)</td>
                  <td style={{ textAlign: "right", fontFamily: "monospace", padding: "4px 8px" }}>
                    {inr.format(taxRefAmount)}
                  </td>
                </tr>
                <tr style={{ fontWeight: "bold" }}>
                  <td style={{ padding: "4px 8px", fontSize: "9.2px" }}>Total Consignment Value</td>
                  <td
                    style={{
                      textAlign: "right",
                      fontFamily: "monospace",
                      padding: "4px 8px",
                      fontSize: "9.2px",
                    }}
                  >
                    {inr.format(totalConsignmentValue)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Bottom Section: Receiver Acknowledgment | Authorized Signatory */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            fontSize: "8.5px",
            boxSizing: "border-box",
          }}
        >
          <div
            style={{
              flex: 1,
              padding: "6px 10px",
              borderRight: "1px solid #000000",
              lineHeight: 1.45,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
            }}
          >
            <div style={{ fontWeight: 900, fontSize: "8.5px" }}>
              RECEIVER ACKNOWLEDGMENT (SITE / CONSIGNEE)
            </div>
            <div style={{ fontSize: "7.8px", color: "#333", marginTop: "2px" }}>
              Received goods in good condition &amp; correct quantity as listed above.
            </div>
            <div
              style={{
                marginTop: "20px",
                display: "flex",
                justifyContent: "space-between",
                fontSize: "8px",
              }}
            >
              <span>Name: {challan.acknowledgment_name || "______________________"}</span>
              <span>
                Date &amp; Stamp:{" "}
                {challan.acknowledgment_date
                  ? formatIsoToDdMmYyyy(String(challan.acknowledgment_date).slice(0, 10))
                  : "________________"}
              </span>
            </div>
          </div>
          <div
            style={{
              width: "195px",
              padding: "6px 10px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              alignItems: "center",
              textAlign: "center",
            }}
          >
            <div style={{ fontWeight: 900, fontSize: "8.8px" }}>For {consignor.legal_name}</div>
            <div style={{ height: "38px" }}></div>
            <div style={{ fontWeight: "bold", fontSize: "8.2px" }}>
              {challan.authorized_signatory
                ? `${challan.authorized_signatory} (Authorized Signatory)`
                : "Authorized Signatory"}
            </div>
          </div>
        </div>
      </div>

      <div
        style={{
          marginTop: "3mm",
          textAlign: "center",
          fontSize: "8pt",
          fontWeight: 400,
          color: "#555555",
          background: "#ffffff",
        }}
      >
        {consignor.name} - Rule 55 Delivery Challan (System Generated Document)
      </div>
    </div>
  );
}
