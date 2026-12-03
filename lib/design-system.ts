/**
 * AVEN360 Enterprise Design System — Centralized UI Tokens
 *
 * Single source of truth for typography, spacing, surface hierarchy,
 * component heights, border radii, and status styling across all ERP modules.
 *
 * Strictly uses weights 400 (Regular), 500 (Medium), and 600 (Semibold).
 * Strictly isolated from protected A4 PDF document rendering (.a4-sheet).
 */

export const AVEN_TYPOGRAPHY = {
  brandTitle: "text-[16px] leading-[22px] font-semibold tracking-[-0.01em]",
  brandSubtitle: "text-[11px] leading-[16px] font-normal text-zinc-500 dark:text-zinc-400",
  pageTitle: "text-[18px] leading-[26px] md:text-[20px] md:leading-[28px] font-semibold tracking-[-0.015em]",
  sectionHeading: "text-[15px] leading-[22px] font-semibold tracking-[-0.01em]",
  subsectionHeading: "text-[14px] leading-[20px] font-medium",
  cardHeading: "text-[13px] leading-[20px] font-medium",
  kpiAmount: "text-[22px] leading-[30px] md:text-[24px] md:leading-[32px] font-semibold tabular-nums tracking-[-0.02em]",
  sidebarNav: "text-[13px] leading-[20px] font-medium",
  navTab: "text-[13px] leading-[20px] font-medium",
  body: "text-[13px] leading-[20px] font-normal",
  secondary: "text-[12px] leading-[18px] font-normal text-zinc-600 dark:text-zinc-400",
  inputLabel: "text-[12px] leading-[18px] font-medium text-zinc-700 dark:text-zinc-300",
  input: "text-[16px] leading-[24px] md:text-[13px] md:leading-[20px] font-normal",
  button: "text-[13px] leading-[20px] font-medium",
  tableHeader: "text-[12px] leading-[18px] font-medium text-zinc-500 dark:text-zinc-400",
  tableCell: "text-[13px] leading-[20px] font-normal",
  tableNumeric: "text-[13px] leading-[20px] font-medium tabular-nums text-right",
  badge: "text-[11px] leading-[16px] font-medium",
  helper: "text-[12px] leading-[18px] font-normal text-zinc-500 dark:text-zinc-400",
  dialogTitle: "text-[16px] leading-[24px] font-semibold tracking-[-0.01em]",
  drawerTitle: "text-[15px] leading-[22px] font-semibold tracking-[-0.01em]",
  tooltip: "text-[12px] leading-[18px] font-normal",
} as const;

export const AVEN_SURFACES = {
  appBg: "bg-zinc-50 dark:bg-[#09090b]",
  sidebarBg: "bg-white dark:bg-[#0e0f12]",
  headerBg: "bg-white/95 dark:bg-[#0e0f12]/95 backdrop-blur-md",
  card: "rounded-[8px] border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111216] text-zinc-900 dark:text-zinc-100",
  cardMuted: "rounded-[8px] border border-zinc-200 dark:border-zinc-800/80 bg-zinc-50 dark:bg-zinc-900/50",
  elevated: "rounded-[8px] border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14151a]",
  input: "h-[44px] md:h-[36px] w-full rounded-[6px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 text-[16px] leading-[24px] md:text-[13px] md:leading-[20px] font-normal text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50 focus-visible:border-amber-500 disabled:cursor-not-allowed disabled:opacity-50",
  select: "h-[44px] md:h-[36px] w-full rounded-[6px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 text-[16px] leading-[24px] md:text-[13px] md:leading-[20px] font-normal text-zinc-900 dark:text-zinc-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50 focus-visible:border-amber-500 disabled:cursor-not-allowed disabled:opacity-50",
} as const;

export const AVEN_LAYOUT = {
  workspacePadding: "p-3 sm:p-4 md:p-6",
  sectionGap: "space-y-5 md:space-y-6",
  cardPadding: "p-3 sm:p-4",
  cardGap: "gap-3 md:gap-4",
} as const;
