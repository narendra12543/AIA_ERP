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
  pageTitle: "text-[15px] leading-[20px] md:text-[16px] md:leading-[22px] font-semibold tracking-[-0.015em]",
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
  appBg: "bg-[#D2D6DC] dark:bg-[#111418]",
  sidebarBg: "bg-[#FFFFFF] dark:bg-[#1B2026]",
  headerBg: "bg-[#FFFFFF] dark:bg-[#1B2026]",
  card: "rounded-[8px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#FFFFFF] dark:bg-[#1B2026] shadow-[0_2px_6px_rgba(15,17,20,0.06),inset_0_1px_0_rgba(255,255,255,0.96)] dark:shadow-none text-[#17191C] dark:text-[#F1F3F5]",
  subTile: "rounded-[6px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#F5F6F8] dark:bg-[#232A31] text-[#17191C] dark:text-[#F1F3F5]",
  cardMuted: "rounded-[6px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#F5F6F8] dark:bg-[#232A31]",
  elevated: "rounded-[8px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#FFFFFF] dark:bg-[#1B2026] shadow-[0_8px_24px_rgba(15,17,20,0.12),inset_0_1px_0_rgba(255,255,255,0.96)] dark:shadow-[0_14px_34px_rgba(0,0,0,0.45)]",
  neutralBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#FFFFFF] dark:bg-[#232A31] hover:bg-[#F1F3F6] dark:hover:bg-[#2B333B] text-[#17191C] dark:text-[#F1F3F5] h-[30px] px-2.5 text-[12px] leading-[16px] font-medium shadow-[0_1px_2px_rgba(15,17,20,0.04)] transition-colors duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  primaryBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[#080808] dark:border-[#E7EDF2] bg-[#080808] dark:bg-[#E7EDF2] hover:bg-[#1C1F24] dark:hover:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#111418] h-[30px] px-3 text-[12px] leading-[16px] font-semibold shadow-[0_1px_3px_rgba(8,8,8,0.22),inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  input:
    "h-[34px] md:h-[32px] w-full rounded-[6px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#FFFFFF] dark:bg-[#111418] px-2.5 text-[16px] leading-[20px] md:text-[12.5px] md:leading-[18px] font-normal text-[#17191C] dark:text-[#F1F3F5] placeholder:text-[#62676D] dark:placeholder:text-[#AAB5C1] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#080808] focus-visible:border-[#080808] dark:focus-visible:ring-[#E7EDF2] dark:focus-visible:border-[#E7EDF2] disabled:cursor-not-allowed disabled:opacity-50",
  select:
    "h-[34px] md:h-[32px] w-full rounded-[6px] border border-[#AAB1BA] dark:border-[#373F48] bg-[#FFFFFF] dark:bg-[#111418] px-2.5 text-[16px] leading-[20px] md:text-[12.5px] md:leading-[18px] font-normal text-[#17191C] dark:text-[#F1F3F5] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#080808] focus-visible:border-[#080808] dark:focus-visible:ring-[#E7EDF2] dark:focus-visible:border-[#E7EDF2] disabled:cursor-not-allowed disabled:opacity-50",
} as const;

export const AVEN_LAYOUT = {
  workspacePadding: "px-[10px] py-2 sm:px-3.5 sm:py-2.5 md:px-4 md:py-2.5",
  sectionGap: "space-y-1.5 sm:space-y-2",
  cardPadding: "p-2 sm:p-2.5",
  cardGap: "gap-1.5 sm:gap-2",
} as const;
