import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { isUserAuthorizedForEntityType, linkErpRecords, recordEntityTimeline } from "@/lib/erp-core";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const entityType = String(req.nextUrl.searchParams.get("entityType") || "").trim();
  const entityId = String(req.nextUrl.searchParams.get("entityId") || "").trim();
  if (!entityType || !entityId) {
    return NextResponse.json({ error: "entityType and entityId are required." }, { status: 400 });
  }
  if (!isUserAuthorizedForEntityType(auth.user as any, entityType)) {
    return NextResponse.json({ error: "Forbidden: Not authorized for this record type." }, { status: 403 });
  }

  const [linksRes, timelineRes] = await Promise.all([
    query(
      `SELECT id, source_type, source_id, source_ref, target_type, target_id, target_ref, relationship_type, notes, created_by_name, created_at
       FROM erp_record_links
       WHERE (source_type = $1 AND source_id = $2)
          OR (target_type = $1 AND target_id = $2)
       ORDER BY created_at DESC
       LIMIT 100`,
      [entityType, entityId]
    ).catch(() => null),
    query(
      `SELECT id, event_type, summary, metadata, actor_name, created_at
       FROM erp_activity_timeline
       WHERE entity_type = $1 AND entity_id = $2
       ORDER BY created_at DESC
       LIMIT 100`,
      [entityType, entityId]
    ).catch(() => null),
  ]);

  const authorizedLinks = (linksRes?.rows || []).filter((lnk: any) => {
    const otherType = lnk.source_type === entityType && lnk.source_id === entityId ? lnk.target_type : lnk.source_type;
    return isUserAuthorizedForEntityType(auth.user as any, otherType);
  });

  return NextResponse.json({
    links: authorizedLinks,
    timeline: timelineRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const sourceType = String(body.sourceType || "").trim();
  const sourceId = String(body.sourceId || "").trim();
  const targetType = String(body.targetType || "").trim();
  const targetId = String(body.targetId || "").trim();
  if (!sourceType || !sourceId || !targetType || !targetId) {
    return NextResponse.json({ error: "sourceType, sourceId, targetType, targetId are required." }, { status: 400 });
  }

  if (
    !isUserAuthorizedForEntityType(auth.user as any, sourceType) ||
    !isUserAuthorizedForEntityType(auth.user as any, targetType)
  ) {
    return NextResponse.json({ error: "Forbidden: Cannot link unauthorized record types." }, { status: 403 });
  }

  await linkErpRecords({
    companyId: String(body.companyId || "primary"),
    sourceType,
    sourceId,
    sourceRef: String(body.sourceRef || ""),
    targetType,
    targetId,
    targetRef: String(body.targetRef || ""),
    relationshipType: String(body.relationshipType || "linked"),
    notes: String(body.notes || ""),
    actorUserId: auth.user.userId,
    actorName: auth.user.name,
  });

  await recordEntityTimeline({
    companyId: String(body.companyId || "primary"),
    entityType: sourceType,
    entityId: sourceId,
    entityRef: String(body.sourceRef || ""),
    eventType: "record_linked",
    summary: `Linked ${targetType.replace(/_/g, " ")} ${body.targetRef || targetId}`,
    actorUserId: auth.user.userId,
    actorName: auth.user.name,
  });

  return NextResponse.json({ success: true });
}
