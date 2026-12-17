import type { DiscoveredBusinessCandidate } from "../types";

export interface ProviderSearchInput {
  location: string;
  keywords: string[];
  businessType?: string;
  radiusKm?: number;
  pageToken?: string;
  limit?: number;
  jobId?: string;
  actorUserId?: string;
}

export interface ProviderSearchOutput {
  providerKey: string;
  candidates: DiscoveredBusinessCandidate[];
  nextPageToken?: string;
  hasMore: boolean;
  unitsUsed: number;
  estimatedCostInr: number;
  unsupportedMode?: boolean;
  limitReached?: boolean;
  warning?: string;
  error?: string;
}

export interface ProviderMetadata {
  providerKey: string;
  displayName: string;
  isPaidProvider: boolean;
  supportsAreaOnly: boolean;
  supportsKeyword: boolean;
  rateLimitSummary: string;
  costSummary: string;
  attributionRequirement: string;
  storageRightsSummary: string;
  exportRightsSummary: string;
}

export interface DiscoveryProviderAdapter {
  meta: ProviderMetadata;
  testConnection(): Promise<{ ok: boolean; status: string; message: string }>;
  search(input: ProviderSearchInput): Promise<ProviderSearchOutput>;
}
