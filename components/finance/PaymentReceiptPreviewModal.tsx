"use client";

import React from "react";
import { Download, Printer, X } from "lucide-react";

interface PaymentReceiptPreviewModalProps {
  paymentId: string | null;
  isDark: boolean;
  onClose: () => void;
}

export default function PaymentReceiptPreviewModal({
  paymentId,
  isDark,
  onClose,
}: PaymentReceiptPreviewModalProps) {
  if (!paymentId) return null;

  const htmlUrl = `/api/finance/receipt-pdf?paymentId=${encodeURIComponent(paymentId)}&format=html`;
  const pdfUrl = `/api/finance/receipt-pdf?paymentId=${encodeURIComponent(paymentId)}&format=pdf`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4" onClick={onClose}>
      <div
        className={`flex h-[88vh] w-full max-w-[820px] flex-col rounded-lg border shadow-2xl ${isDark ? "bg-[#111316] border-zinc-800 text-zinc-100" : "bg-white border-[#AAB1BA] text-[#17191C]"}`}
        onClick={(e) => e.stopPropagation()}
        data-testid="payment-receipt-modal"
      >
        <div className={`flex items-center justify-between border-b px-3 py-2 ${isDark ? "border-zinc-800" : "border-[#D5DAE0]"}`}>
          <div className="text-[13.5px] font-semibold">Payment Receipt Preview</div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const win = window.open(htmlUrl, "_blank", "noopener,noreferrer");
                if (win) setTimeout(() => win.print(), 400);
              }}
              className={`flex h-[28px] items-center gap-1 rounded border px-2 text-[11px] font-medium ${isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-[#AAB1BA] hover:bg-zinc-100"}`}
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
            <a
              href={pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex h-[28px] items-center gap-1 rounded px-2.5 text-[11px] font-medium ${isDark ? "bg-white text-black" : "bg-[#080808] text-white"}`}
            >
              <Download className="h-3.5 w-3.5" /> Download PDF
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt preview"
              className={`flex h-7 w-7 items-center justify-center rounded border ${isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-[#CBD2D9] hover:bg-zinc-100"}`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div className="flex-1 bg-zinc-100">
          <iframe src={htmlUrl} title="Payment Receipt Preview" className="h-full w-full border-0 bg-white" />
        </div>
      </div>
    </div>
  );
}
