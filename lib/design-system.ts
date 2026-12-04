/**
 * AVEN360 Monochrome Enterprise Design System — Centralized UI Tokens
 *
 * Palette:
 *   Dark : bg #101012 | surface #18181B | secondary #202023 | hover #27272A | border #303036 | interactive #38383D | text #E4E4E7 / #A1A1AA
 *   Light: bg #F7F7F8 | surface #FFFFFF | secondary #F4F4F5 | hover #EDEDF0 | border #E4E4E7 | interactive #D4D4D8 | text #18181B / #52525B
 *
 * Strictly uses weights 400 (Regular), 500 (Medium), and 600 (Semibold).
 * Strictly isolated from protected A4 PDF document rendering (.a4-sheet) and email HTML (.aven-email-content).
 */

export const AVEN_TYPOGRAPHY = {
  brandTitle: "text-[15px] md:text-[16px] leading-[22px] font-semibold tracking-[-0.01em]",
  brandSubtitle: "text-[11px] leading-[15px] font-normal text-[#52525B] dark:text-[#A1A1AA]",
  pageTitle: "text-[16px] leading-[22px] md:text-[18px] md:leading-[24px] font-semibold tracking-[-0.015em]",
  sectionHeading: "text-[13px] leading-[18px] md:text-[14px] md:leading-[20px] font-medium tracking-[-0.01em]",
  subsectionHeading: "text-[13px] leading-[18px] font-medium",
  cardHeading: "text-[12px] md:text-[13px] leading-[18px] font-medium",
  kpiAmount: "text-[18px] leading-[24px] md:text-[20px] md:leading-[26px] font-medium tabular-nums tracking-[-0.02em]",
  sidebarNav: "text-[13px] leading-[18px] font-medium",
  navTab: "text-[12px] md:text-[13px] leading-[18px] font-medium",
  body: "text-[13px] leading-[19px] font-normal",
  secondary: "text-[12px] leading-[17px] font-normal text-[#52525B] dark:text-[#A1A1AA]",
  inputLabel: "text-[12px] leading-[16px] font-medium text-[#52525B] dark:text-[#A1A1AA]",
  input: "text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal",
  button: "text-[12px] leading-[16px] font-medium",
  tableHeader: "text-[12px] leading-[16px] font-medium text-[#52525B] dark:text-[#A1A1AA]",
  tableCell: "text-[12px] md:text-[13px] leading-[18px] font-normal",
  tableNumeric: "text-[12px] md:text-[13px] leading-[18px] font-medium tabular-nums text-right",
  badge: "text-[11px] leading-[16px] font-medium",
  helper: "text-[12px] leading-[17px] font-normal text-[#52525B] dark:text-[#A1A1AA]",
  dialogTitle: "text-[15px] md:text-[16px] leading-[22px] font-semibold tracking-[-0.01em]",
  drawerTitle: "text-[15px] leading-[20px] font-semibold tracking-[-0.01em]",
  tooltip: "text-[12px] leading-[16px] font-normal",
} as const;

export const AVEN_SURFACES = {
  appBg: "bg-[#F7F7F8] dark:bg-[#101012]",
  sidebarBg: "bg-[#FFFFFF] dark:bg-[#18181B]",
  headerBg: "bg-[#FFFFFF]/95 dark:bg-[#18181B]/95 backdrop-blur-md",
  card: "rounded-[8px] border border-[#E4E4E7] dark:border-[#303036] bg-[#FFFFFF] dark:bg-[#18181B] text-[#18181B] dark:text-[#E4E4E7]",
  cardMuted: "rounded-[8px] border border-[#E4E4E7] dark:border-[#303036] bg-[#F4F4F5] dark:bg-[#202023]",
  elevated: "rounded-[8px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#FFFFFF] dark:bg-[#202023]",
  neutralBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] h-[32px] px-3 text-[12px] leading-[16px] font-medium transition-colors duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  input:
    "h-[38px] md:h-[32px] w-full rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#FFFFFF] dark:bg-[#101012] px-2.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#18181B] dark:text-[#E4E4E7] placeholder:text-[#71717A] dark:placeholder:text-[#71717A] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#71717A] focus-visible:border-[#71717A] disabled:cursor-not-allowed disabled:opacity-50",
  select:
    "h-[38px] md:h-[32px] w-full rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#FFFFFF] dark:bg-[#101012] px-2.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#18181B] dark:text-[#E4E4E7] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#71717A] focus-visible:border-[#71717A] disabled:cursor-not-allowed disabled:opacity-50",
} as const;

export const AVEN_LAYOUT = {
  workspacePadding: "px-3 py-3 sm:px-4 sm:py-4 md:px-6 md:py-5",
  sectionGap: "space-y-3 md:space-y-4",
  cardPadding: "p-2.5 sm:p-3 md:p-4",
  cardGap: "gap-2.5 md:gap-3",
} as const;
