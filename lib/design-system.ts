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
  appBg: "bg-[#ECEEF2] dark:bg-[#08080A]",
  sidebarBg: "bg-[rgba(255,255,255,0.78)] dark:bg-[rgba(12,12,15,0.82)] backdrop-blur-xl",
  headerBg: "bg-[rgba(255,255,255,0.78)] dark:bg-[rgba(12,12,15,0.78)] backdrop-blur-xl",
  card: "rounded-[14px] border border-white/90 dark:border-white/[0.11] bg-[linear-gradient(155deg,rgba(255,255,255,0.88)_0%,rgba(247,248,251,0.74)_100%)] dark:bg-[linear-gradient(155deg,rgba(30,30,36,0.84)_0%,rgba(16,16,20,0.78)_100%)] backdrop-blur-xl shadow-[0_10px_28px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.10)] text-[#080808] dark:text-[#FFFFFF]",
  cardMuted: "rounded-[12px] border border-[#E2E4EA] dark:border-[#34343C] bg-[rgba(244,245,248,0.88)] dark:bg-[rgba(28,28,34,0.82)]",
  elevated: "rounded-[14px] border border-[#E2E4EA] dark:border-[#34343C] bg-[rgba(255,255,255,0.92)] dark:bg-[rgba(24,24,28,0.88)] backdrop-blur-xl shadow-[0_12px_32px_rgba(15,23,42,0.08)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)]",
  neutralBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-[#DCDFE6] dark:border-[#34343C] bg-[rgba(255,255,255,0.86)] dark:bg-[rgba(24,24,28,0.84)] hover:bg-[#F3F4F6] dark:hover:bg-[#232329] text-[#080808] dark:text-[#FFFFFF] h-[32px] px-3 text-[12px] leading-[16px] font-medium transition-colors duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  primaryBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1E1E22] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] h-[32px] px-3 text-[12px] leading-[16px] font-medium shadow-sm transition-colors duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  input:
    "h-[38px] md:h-[32px] w-full rounded-[9px] border border-[#DCDFE6] dark:border-[#34343C] bg-[rgba(255,255,255,0.90)] dark:bg-[rgba(12,12,16,0.86)] px-2.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#080808] dark:text-[#FFFFFF] placeholder:text-[#6B7280] dark:placeholder:text-[#8E8E98] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#525252] focus-visible:border-[#525252] dark:focus-visible:ring-[#B5B5B5] dark:focus-visible:border-[#B5B5B5] disabled:cursor-not-allowed disabled:opacity-50",
  select:
    "h-[38px] md:h-[32px] w-full rounded-[9px] border border-[#DCDFE6] dark:border-[#34343C] bg-[rgba(255,255,255,0.90)] dark:bg-[rgba(12,12,16,0.86)] px-2.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#080808] dark:text-[#FFFFFF] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#525252] focus-visible:border-[#525252] dark:focus-visible:ring-[#B5B5B5] dark:focus-visible:border-[#B5B5B5] disabled:cursor-not-allowed disabled:opacity-50",
} as const;

export const AVEN_LAYOUT = {
  workspacePadding: "px-3 py-3 sm:px-4 sm:py-4 md:px-6 md:py-5",
  sectionGap: "space-y-3 md:space-y-4",
  cardPadding: "p-2.5 sm:p-3 md:p-4",
  cardGap: "gap-2.5 md:gap-3",
} as const;
