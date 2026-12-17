import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { checkOriginCsrf, logAudit } from "@/lib/auth";
import { requireALeadsAuth } from "@/lib/aleads/server";
import { getGooglePlacesConfig, saveGooglePlacesConfig, googlePlacesProvider } from "@/lib/aleads/providers/google-places";
import { osmOverpassProvider } from "@/lib/aleads/providers/osm-overpass";
import { erpDirectoryProvider, industrialSourcesProvider, INDUSTRIAL_DIRECTORY_RESOURCES } from "@/lib/aleads/providers/industrial-sources";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;

  const [cfgRes, gCfg, usageRes] = await Promise.all([
    query(
      `SELECT provider_key, display_name, is_enabled, is_paid_provider, billing_approved, kill_switch_active,
              monthly_budget_units, monthly_used_units, usage_period, last_test_status, last_test_at, last_test_message
       FROM aleads_provider_configs
       ORDER BY is_paid_provider ASC, display_name ASC`,
      []
    ),
    getGooglePlacesConfig(),
    query(
      `SELECT provider_key, COUNT(*)::int AS calls, COALESCE(SUM(units_consumed), 0)::int AS units, COALESCE(SUM(estimated_cost_inr), 0)::numeric AS est_inr
       FROM aleads_provider_usage
       GROUP BY provider_key`,
      []
    ).catch(() => null),
  ]);

  const usageMap = new Map((usageRes?.rows || []).map((r: any) => [r.provider_key, r]));
  const metadataMap = {
    osm_overpass: osmOverpassProvider.meta,
    erp_directory: erpDirectoryProvider.meta,
    industrial_sources: industrialSourcesProvider.meta,
    google_places: googlePlacesProvider.meta,
  } as Record<string, any>;

  const providers = (cfgRes?.rows || []).map((r: any) => ({
    ...r,
    meta: metadataMap[r.provider_key] || null,
    keyConfigured: r.provider_key === "google_places" ? gCfg.keyConfigured : true,
    credentialSource: r.provider_key === "google_places" ? gCfg.source : "free_or_internal",
    usageSummary: usageMap.get(r.provider_key) || { calls: 0, units: 0, est_inr: 0 },
  }));

  return NextResponse.json({
    providers,
    industrialDirectories: INDUSTRIAL_DIRECTORY_RESOURCES,
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const gate = await requireALeadsAuth(req, { permission: "aleads.providers_manage" });
  if ("errorRes" in gate) return gate.errorRes;
  const { user } = gate;

  try {
    const body = await req.json();
    const action = String(body.action || "");
    const providerKey = String(body.providerKey || "").trim();

    if (action === "test_connection") {
      let result: { ok: boolean; status: string; message: string };
      if (providerKey === "osm_overpass") result = await osmOverpassProvider.testConnection();
      else if (providerKey === "google_places") result = await googlePlacesProvider.testConnection();
      else if (providerKey === "erp_directory") result = await erpDirectoryProvider.testConnection();
      else if (providerKey === "industrial_sources") result = await industrialSourcesProvider.testConnection();
      else result = { ok: true, status: "ready", message: "Website SSRF-safe reader online." };

      await query(
        `UPDATE aleads_provider_configs
         SET last_test_status = $1, last_test_at = NOW(), last_test_message = $2, updated_at = CURRENT_TIMESTAMP
         WHERE provider_key = $3`,
        [result.status, result.message.slice(0, 240), providerKey]
      ).catch(() => {});

      return NextResponse.json({ ok: result.ok, providerKey, ...result });
    }

    if (action === "update_config") {
      if (providerKey === "google_places") {
        await saveGooglePlacesConfig(
          {
            apiKey: body.apiKey,
            isEnabled: body.isEnabled,
            billingApproved: body.billingApproved,
            killSwitchActive: body.killSwitchActive,
            monthlyBudgetUnits: body.monthlyBudgetUnits,
          },
          user.email
        );
      } else {
        await query(
          `UPDATE aleads_provider_configs
           SET is_enabled = COALESCE($1, is_enabled),
               kill_switch_active = COALESCE($2, kill_switch_active),
               updated_by = $3,
               updated_at = CURRENT_TIMESTAMP
           WHERE provider_key = $4`,
          [body.isEnabled ?? null, body.killSwitchActive ?? null, user.email, providerKey]
        );
      }
      await logAudit(
        user.userId,
        "ALEADS_PROVIDER_CONFIG_UPDATED",
        { providerKey, isEnabled: body.isEnabled, billingApproved: body.billingApproved },
        { actorName: user.name, module: "aleads", recordRef: providerKey, outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to update provider settings." }, { status: 500 });
  }
}
