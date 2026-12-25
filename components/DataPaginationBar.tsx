"use client";

import React, { useMemo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export interface DataPaginationBarProps {
  page: number;
  totalPages: number;
  totalItems: number;
  limit: number;
  onPageChange: (page: number) => void;
  onLimitChange?: (limit: number) => void;
  pageSizeOptions?: number[];
  isDark?: boolean;
  disabled?: boolean;
  itemLabel?: string;
  selectedCount?: number;
  onClearSelection?: () => void;
  extraSummaryText?: string;
  testIdPrefix?: string;
}

export default function DataPaginationBar({
  page,
  totalPages,
  totalItems,
  limit,
  onPageChange,
  onLimitChange,
  pageSizeOptions = [10, 25, 50, 100],
  isDark = false,
  disabled = false,
  itemLabel = "records",
  selectedCount = 0,
  onClearSelection,
  extraSummaryText,
  testIdPrefix = "pagination",
}: DataPaginationBarProps) {
  const safeTotalPages = Math.max(1, Number(totalPages || 1));
  const safePage = Math.min(safeTotalPages, Math.max(1, Number(page || 1)));
  const startRow = totalItems === 0 ? 0 : (safePage - 1) * limit + 1;
  const endRow = totalItems === 0 ? 0 : Math.min(totalItems, safePage * limit);

  const pageNumbers = useMemo(() => {
    const pages: Array<number | "ellipsis-left" | "ellipsis-right"> = [];
    if (safeTotalPages <= 7) {
      for (let i = 1; i <= safeTotalPages; i++) pages.push(i);
      return pages;
    }
    pages.push(1);
    const left = Math.max(2, safePage - 1);
    const right = Math.min(safeTotalPages - 1, safePage + 1);
    if (left > 2) pages.push("ellipsis-left");
    for (let i = left; i <= right; i++) pages.push(i);
    if (right < safeTotalPages - 1) pages.push("ellipsis-right");
    pages.push(safeTotalPages);
    return pages;
  }, [safePage, safeTotalPages]);

  const btnBase = isDark
    ? "border-[#373F48] bg-[#232A31] hover:bg-[#2B333B] text-[#F1F3F5] disabled:opacity-40"
    : "border-[#AAB1BA] bg-[#FFFFFF] hover:bg-[#F4F6F8] text-[#17191C] disabled:opacity-40";
  const activeCls = isDark
    ? "bg-[#E7EDF2] text-[#111418] border-[#E7EDF2] font-semibold"
    : "bg-[#080808] text-[#FFFFFF] border-[#080808] font-semibold";
  const selectCls = isDark
    ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]";
  const mutedCls = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";

  return (
    <div
      data-testid={`${testIdPrefix}-bar`}
      className="px-3 sm:px-3.5 py-2 border-t border-[#AAB1BA] dark:border-[#373F48] flex flex-wrap items-center justify-between gap-2 text-[12px]"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span data-testid={`${testIdPrefix}-summary`} className={`${mutedCls} tabular-nums`}>
          Showing <strong className="text-current">{startRow}-{endRow}</strong> of{" "}
          <strong className="text-current">{totalItems}</strong> {itemLabel}
          {extraSummaryText ? ` · ${extraSummaryText}` : ""}
        </span>
        {selectedCount > 0 && (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-current/15 text-[11px]">
            <span>{selectedCount} selected</span>
            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                className="underline cursor-pointer opacity-80 hover:opacity-100"
              >
                Clear
              </button>
            )}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {onLimitChange && (
          <label className="inline-flex items-center gap-1.5 text-[11.5px]">
            <span className={`${mutedCls} hidden sm:inline`}>Rows:</span>
            <select
              aria-label="Rows per page"
              data-testid={`${testIdPrefix}-limit`}
              disabled={disabled}
              value={limit}
              onChange={(e) => onLimitChange(Number(e.target.value) || 25)}
              className={`h-8 px-2 rounded-[7px] border text-[12px] cursor-pointer focus:outline-none ${selectCls}`}
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} / page
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid={`${testIdPrefix}-prev`}
            disabled={disabled || safePage <= 1}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            className={`h-8 px-2 sm:px-2.5 rounded-[7px] border inline-flex items-center gap-1 text-[12px] cursor-pointer disabled:cursor-not-allowed transition ${btnBase}`}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden min-[420px]:inline">Prev</span>
          </button>

          <div className="hidden sm:flex items-center gap-1">
            {pageNumbers.map((p) =>
              typeof p === "string" ? (
                <span key={p} className={`px-1 ${mutedCls}`}>
                  ...
                </span>
              ) : (
                <button
                  key={p}
                  type="button"
                  data-testid={`${testIdPrefix}-page-${p}`}
                  aria-current={p === safePage ? "page" : undefined}
                  disabled={disabled}
                  onClick={() => onPageChange(p)}
                  className={`min-w-8 h-8 px-2 rounded-[7px] border text-[12px] tabular-nums cursor-pointer transition ${
                    p === safePage ? activeCls : btnBase
                  }`}
                >
                  {p}
                </button>
              )
            )}
          </div>

          {safeTotalPages > 1 && (
            <select
              aria-label="Jump to page"
              data-testid={`${testIdPrefix}-jump`}
              disabled={disabled}
              value={safePage}
              onChange={(e) => onPageChange(Number(e.target.value) || 1)}
              className={`h-8 px-2 rounded-[7px] border text-[12px] tabular-nums cursor-pointer focus:outline-none ${selectCls}`}
            >
              {Array.from({ length: safeTotalPages }, (_, i) => i + 1).map((p) => (
                <option key={p} value={p}>
                  Pg {p}/{safeTotalPages}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            data-testid={`${testIdPrefix}-next`}
            disabled={disabled || safePage >= safeTotalPages}
            onClick={() => onPageChange(Math.min(safeTotalPages, safePage + 1))}
            className={`h-8 px-2 sm:px-2.5 rounded-[7px] border inline-flex items-center gap-1 text-[12px] cursor-pointer disabled:cursor-not-allowed transition ${btnBase}`}
          >
            <span className="hidden min-[420px]:inline">Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
