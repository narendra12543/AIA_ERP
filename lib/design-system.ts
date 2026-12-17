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
  appBg: "bg-[#E9EDF3] dark:bg-[#060709]",
  sidebarBg: "bg-[rgba(255,255,255,0.76)] dark:bg-[rgba(12,13,17,0.82)] backdrop-blur-xl",
  headerBg: "bg-[rgba(255,255,255,0.76)] dark:bg-[rgba(12,13,17,0.80)] backdrop-blur-xl",
  card: "rounded-[16px] border border-white/85 dark:border-white/[0.11] bg-[linear-gradient(155deg,rgba(255,255,255,0.88)_0%,rgba(243,246,251,0.72)_100%)] dark:bg-[linear-gradient(155deg,rgba(28,31,38,0.84)_0%,rgba(14,16,21,0.80)_100%)] backdrop-blur-md shadow-[0_14px_34px_-10px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.96)] dark:shadow-[0_16px_38px_-10px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.12)] text-[#09090B] dark:text-[#FAFAFA]",
  subTile: "rounded-[12px] border border-white/85 dark:border-white/[0.09] bg-[linear-gradient(160deg,rgba(255,255,255,0.84)_0%,rgba(246,248,252,0.68)_100%)] dark:bg-[linear-gradient(160deg,rgba(36,39,48,0.68)_0%,rgba(20,22,28,0.64)_100%)] shadow-[0_4px_14px_-4px_rgba(15,23,42,0.05),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_6px_16px_-4px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.08)]",
  cardMuted: "rounded-[12px] border border-black/[0.07] dark:border-white/[0.09] bg-[rgba(243,245,249,0.78)] dark:bg-[rgba(26,28,34,0.78)]",
  elevated: "rounded-[16px] border border-white/90 dark:border-white/[0.14] bg-[rgba(255,255,255,0.92)] dark:bg-[rgba(22,24,29,0.90)] backdrop-blur-xl shadow-[0_18px_44px_-12px_rgba(15,23,42,0.14),inset_0_1px_0_rgba(255,255,255,0.96)] dark:shadow-[0_20px_48px_-12px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.12)]",
  neutralBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] border border-black/[0.09] dark:border-white/[0.14] bg-[linear-gradient(180deg,rgba(255,255,255,0.95),rgba(246,248,251,0.85))] dark:bg-[linear-gradient(180deg,rgba(36,39,46,0.88),rgba(22,24,29,0.88))] hover:bg-white dark:hover:bg-[rgba(44,48,56,0.95)] text-[#09090B] dark:text-[#FAFAFA] h-[34px] px-3.5 text-[12.5px] leading-[16px] font-medium shadow-[0_2px_6px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.08)] transition-all duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  primaryBtn:
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] border border-[#09090B] dark:border-white/90 bg-[linear-gradient(180deg,#1F2024_0%,#08080A_100%)] dark:bg-[linear-gradient(180deg,#FFFFFF_0%,#E4E7EC_100%)] hover:opacity-92 text-[#FFFFFF] dark:text-[#08080A] h-[34px] px-3.5 text-[12.5px] leading-[16px] font-medium shadow-[0_6px_16px_-4px_rgba(9,9,11,0.32),inset_0_1px_0_rgba(255,255,255,0.18)] dark:shadow-[0_6px_16px_-4px_rgba(255,255,255,0.18),inset_0_1px_0_rgba(255,255,255,0.9)] transition-all duration-150 cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50",
  input:
    "h-[40px] md:h-[34px] w-full rounded-[10px] border border-black/[0.10] dark:border-white/[0.14] bg-[rgba(255,255,255,0.88)] dark:bg-[rgba(12,13,17,0.86)] px-3 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#09090B] dark:text-[#FAFAFA] placeholder:text-[#6B7280] dark:placeholder:text-[#8E939E] shadow-[inset_0_1px_2px_rgba(15,23,42,0.03)] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#18181B] focus-visible:border-[#18181B] dark:focus-visible:ring-[#D4D4D8] dark:focus-visible:border-[#D4D4D8] disabled:cursor-not-allowed disabled:opacity-50",
  select:
    "h-[40px] md:h-[34px] w-full rounded-[10px] border border-black/[0.10] dark:border-white/[0.14] bg-[rgba(255,255,255,0.88)] dark:bg-[rgba(12,13,17,0.86)] px-3 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#09090B] dark:text-[#FAFAFA] shadow-[inset_0_1px_2px_rgba(15,23,42,0.03)] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#18181B] focus-visible:border-[#18181B] dark:focus-visible:ring-[#D4D4D8] dark:focus-visible:border-[#D4D4D8] disabled:cursor-not-allowed disabled:opacity-50",
} as const;

export const AVEN_LAYOUT = {
  workspacePadding: "px-3 py-3 sm:px-4 sm:py-4 md:px-6 md:py-5",
  sectionGap: "space-y-3 md:space-y-4",
  cardPadding: "p-2.5 sm:p-3 md:p-4",
  cardGap: "gap-2.5 md:gap-3",
} as const;
