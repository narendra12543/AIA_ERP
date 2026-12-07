/**
 * AVEN360 Signature Monochrome Design System — Centralized UI Tokens
 *
 * Light (Default): bg #FFFFFF | card #FFFFFF | secondary #F5F5F5 | hover #F5F5F5 | border #DADADA | text #080808 / #525252 | sidebar #080808
 * Dark           : bg #080808 | card #101010 | secondary #181818 | hover #181818 | border #363636 | text #FFFFFF / #B5B5B5 | sidebar #FFFFFF
 *
 * Strictly uses weights 400 (Regular), 500 (Medium), and 600 (Semibold).
 * Strictly isolated from protected A4 PDF document rendering (.a4-sheet) and email HTML (.aven-email-content).
 */

export const AVEN_TYPOGRAPHY = {
  brandTitle: "text-[15px] md:text-[16px] leading-[22px] font-semibold tracking-[-0.01em]",
  brandSubtitle: "text-[11px] leading-[15px] font-normal text-[#525252] dark:text-[#B5B5B5]",
  pageTitle: "text-[16px] leading-[22px] md:text-[18px] md:leading-[24px] font-semibold tracking-[-0.015em]",
  sectionHeading: "text-[13px] leading-[18px] md:text-[14px] md:leading-[20px] font-medium tracking-[-0.01em]",
  subsectionHeading: "text-[13px] leading-[18px] font-medium",
  cardHeading: "text-[12px] md:text-[13px] leading-[18px] font-medium",
  kpiAmount: "text-[18px] leading-[24px] md:text-[20px] md:leading-[26px] font-medium tabular-nums tracking-[-0.02em]",
  sidebarNav: "text-[13px] leading-[18px] font-medium",
  navTab: "text-[12px] md:text-[13px] leading-[18px] font-medium",
  body: "text-[13px] leading-[19px] font-normal",
  secondary: "text-[12px] leading-[17px] font-normal text-[#525252] dark:text-[#B5B5B5]",
  inputLabel: "text-[12px] leading-[16px] font-medium text-[#525252] dark:text-[#B5B5B5]",
  input: "text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal",
  button: "text-[12px] leading-[16px] font-medium",
  tableHeader: "text-[12px] leading-[16px] font-medium text-[#525252] dark:text-[#B5B5B5]",
  tableCell: "text-[12px] md:text-[13px] leading-[18px] font-normal",
  tableNumeric: "text-[12px] md:text-[13px] leading-[18px] font-medium tabular-nums text-right",
  badge: "text-[11px] leading-[16px] font-medium",
  helper: "text-[12px] leading-[17px] font-normal text-[#525252] dark:text-[#B5B5B5]",
  dialogTitle: "text-[15px] md:text-[16px] leading-[22px] font-semibold tracking-[-0.01em]",
  drawerTitle: "text-[15px] leading-[20px] font-semibold tracking-[-0.01em]",
  tooltip: "text-[12px] leading-[16px] font-normal",
} as const;

export const AVEN_SURFACES = {
  appBg: "bg-[#FFFFFF] dark:bg-[#080808]",
  sidebarBg: "bg-[#080808] dark:bg-[#FFFFFF]",
  headerBg: "bg-[#FFFFFF]/95 dark:bg-[#080808]/95 backdrop-blur-md",
  card: "rounded-[8px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF]",
  cardMuted: "rounded-[8px] border border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818]",
  elevated: "rounded-[8px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#181818]",
  neutralBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] h-[32px] px-3 text-[12px] leading-[16px] font-medium transition-colors duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  primaryBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] h-[32px] px-3 text-[12px] leading-[16px] font-medium transition-colors duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  input:
    "h-[38px] md:h-[32px] w-full rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#080808] px-2.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#080808] dark:text-[#FFFFFF] placeholder:text-[#525252] dark:placeholder:text-[#B5B5B5] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#525252] focus-visible:border-[#525252] dark:focus-visible:ring-[#B5B5B5] dark:focus-visible:border-[#B5B5B5] disabled:cursor-not-allowed disabled:opacity-50",
  select:
    "h-[38px] md:h-[32px] w-full rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#080808] px-2.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#080808] dark:text-[#FFFFFF] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#525252] focus-visible:border-[#525252] dark:focus-visible:ring-[#B5B5B5] dark:focus-visible:border-[#B5B5B5] disabled:cursor-not-allowed disabled:opacity-50",
} as const;

export const AVEN_LAYOUT = {
  workspacePadding: "px-3 py-3 sm:px-4 sm:py-4 md:px-6 md:py-5",
  sectionGap: "space-y-3 md:space-y-4",
  cardPadding: "p-2.5 sm:p-3 md:p-4",
  cardGap: "gap-2.5 md:gap-3",
} as const;
