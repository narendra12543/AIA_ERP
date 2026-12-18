import { GSTIN_REGEX } from "./company-profiles";

export const INDIAN_STATE_NAME_TO_CODE: Record<string, string> = {
  "JAMMU AND KASHMIR": "01",
  "JAMMU & KASHMIR": "01",
  "HIMACHAL PRADESH": "02",
  "PUNJAB": "03",
  "CHANDIGARH": "04",
  "UTTARAKHAND": "05",
  "UTTARANCHAL": "05",
  "HARYANA": "06",
  "DELHI": "07",
  "NEW DELHI": "07",
  "NCT OF DELHI": "07",
  "RAJASTHAN": "08",
  "UTTAR PRADESH": "09",
  "BIHAR": "10",
  "SIKKIM": "11",
  "ARUNACHAL PRADESH": "12",
  "NAGALAND": "13",
  "MANIPUR": "14",
  "MIZORAM": "15",
  "TRIPURA": "16",
  "MEGHALAYA": "17",
  "ASSAM": "18",
  "WEST BENGAL": "19",
  "JHARKHAND": "20",
  "ODISHA": "21",
  "ORISSA": "21",
  "CHHATTISGARH": "22",
  "MADHYA PRADESH": "23",
  "GUJARAT": "24",
  "DAMAN AND DIU": "25",
  "DAMAN & DIU": "25",
  "DADRA AND NAGAR HAVELI": "26",
  "DADRA & NAGAR HAVELI": "26",
  "DADRA AND NAGAR HAVELI AND DAMAN AND DIU": "26",
  "MAHARASHTRA": "27",
  "KARNATAKA": "29",
  "GOA": "30",
  "LAKSHADWEEP": "31",
  "KERALA": "32",
  "TAMIL NADU": "33",
  "TAMILNADU": "33",
  "PUDUCHERRY": "34",
  "PONDICHERRY": "34",
  "ANDAMAN AND NICOBAR ISLANDS": "35",
  "ANDAMAN & NICOBAR": "35",
  "TELANGANA": "36",
  "ANDHRA PRADESH": "37",
  "LADAKH": "38",
  "OTHER TERRITORY": "97",
};

export const INDIAN_STATE_CODE_TO_LABEL: Record<string, string> = {
  "01": "01-Jammu & Kashmir",
  "02": "02-Himachal Pradesh",
  "03": "03-Punjab",
  "04": "04-Chandigarh",
  "05": "05-Uttarakhand",
  "06": "06-Haryana",
  "07": "07-Delhi",
  "08": "08-Rajasthan",
  "09": "09-Uttar Pradesh",
  "10": "10-Bihar",
  "11": "11-Sikkim",
  "12": "12-Arunachal Pradesh",
  "13": "13-Nagaland",
  "14": "14-Manipur",
  "15": "15-Mizoram",
  "16": "16-Tripura",
  "17": "17-Meghalaya",
  "18": "18-Assam",
  "19": "19-West Bengal",
  "20": "20-Jharkhand",
  "21": "21-Odisha",
  "22": "22-Chhattisgarh",
  "23": "23-Madhya Pradesh",
  "24": "24-Gujarat",
  "25": "25-Daman & Diu",
  "26": "26-Dadra & Nagar Haveli and Daman & Diu",
  "27": "27-Maharashtra",
  "29": "29-Karnataka",
  "30": "30-Goa",
  "31": "31-Lakshadweep",
  "32": "32-Kerala",
  "33": "33-Tamil Nadu",
  "34": "34-Puducherry",
  "35": "35-Andaman & Nicobar Islands",
  "36": "36-Telangana",
  "37": "37-Andhra Pradesh",
  "38": "38-Ladakh",
  "97": "97-Other Territory",
};

const VALID_GST_STATE_CODES = new Set<string>([
  ...Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, "0")),
  "97",
]);

export function normalizeIndianGstStateCode(raw?: string | null): string | null {
  const clean = String(raw || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!clean) return null;
  const twoDigit = clean.match(/^(0[1-9]|[12][0-9]|3[0-8]|97)(?:$|[^0-9])/);
  if (twoDigit && VALID_GST_STATE_CODES.has(twoDigit[1])) return twoDigit[1];
  const oneDigit = clean.match(/^([1-9])(?:$|[^0-9])/);
  if (oneDigit) {
    const padded = `0${oneDigit[1]}`;
    if (VALID_GST_STATE_CODES.has(padded)) return padded;
  }
  const withoutPrefix = clean.replace(/^\d{1,2}\s*[-–:]\s*/, "");
  return INDIAN_STATE_NAME_TO_CODE[clean] || INDIAN_STATE_NAME_TO_CODE[withoutPrefix] || null;
}

export function normalizePlaceOfSupplyLabel(raw?: string | null, fallbackGstin?: string | null): string | null {
  const code =
    normalizeIndianGstStateCode(raw) ||
    (fallbackGstin && GSTIN_REGEX.test(String(fallbackGstin).trim().toUpperCase())
      ? normalizeIndianGstStateCode(fallbackGstin)
      : null);
  if (!code) return null;
  return INDIAN_STATE_CODE_TO_LABEL[code] || `${code}-${String(raw || "").trim()}`;
}

export function detectIntraStateOrNull(
  placeOfSupply?: string | null,
  customerGstin?: string | null,
  issuingGstin?: string | null,
  issuingStateCode?: string | null
): boolean | null {
  const supplierCode =
    normalizeIndianGstStateCode(issuingGstin) ||
    normalizeIndianGstStateCode(issuingStateCode);
  const posCode =
    normalizeIndianGstStateCode(placeOfSupply) ||
    (customerGstin && GSTIN_REGEX.test(String(customerGstin).trim().toUpperCase())
      ? normalizeIndianGstStateCode(customerGstin)
      : null);
  if (!supplierCode || !posCode) return null;
  return supplierCode === posCode;
}
