import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export {
  formatINR,
  formatDisplayDate,
  formatDisplayTimestamp,
  formatFinancialYearLabel,
  formatStatusLabel,
} from "./format";
