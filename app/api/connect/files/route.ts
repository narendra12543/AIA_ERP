import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, checkRateLimit, extractTrustedIp, logAudit } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import { storePrivateFile, validatePrivateFileUpload } from "@/lib/private-files";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!isFeatureEnabled("aconnect") && !isFeatureEnabled("managementReporting")) {
    return NextResponse.json({ error: "Module disabled by feature flag." }, { status: 403 });
  }

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session cannot upload files." }, { status: 403 });
  }

  const canUpload =
    hasPermission(auth.user, "connect.message") ||
    hasPermission(auth.user, "reports.share") ||
    hasPermission(auth.user, "reports.submit");
  if (!canUpload) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ip = extractTrustedIp(req);
  const rl = await checkRateLimit(`cfile_up:${auth.user.userId}:${ip}`, 30);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Upload limit exceeded. Try again in ${rl.waitSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
    if (!ws) {
      return NextResponse.json({ error: "Forbidden workspace access." }, { status: 403 });
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const validated = validatePrivateFileUpload({
      fileName: file.name || "attachment",
      mimeType: file.type || "",
      buffer,
    });
    if (!validated.ok) {
      const rejectReason = "error" in validated ? validated.error : "Rejected file";
      await logAudit(
        auth.user.userId,
        "CONNECT_FILE_REJECTED",
        { fileName: file.name, reason: rejectReason },
        { actorName: auth.user.name, module: "connect_files", outcome: "BLOCKED" }
      );
      return NextResponse.json({ error: rejectReason }, { status: 400 });
    }

    const sourceModule = String(formData.get("sourceModule") || "connect").toLowerCase();
    const validModule = sourceModule === "report" || sourceModule === "calendar" ? sourceModule : "connect";
    if (validModule === "report" && (auth.user as any).coreExpired) {
      return NextResponse.json(
        { error: "Core ERP session locked. Unlock with Passkey or sign in again.", code: "CORE_SESSION_EXPIRED" },
        { status: 401 }
      );
    }
    const sourceRecordId = formData.get("sourceRecordId") ? String(formData.get("sourceRecordId")) : null;
    const rawClass = String(formData.get("dataClassification") || "").trim();
    const validClass: "Internal" | "Confidential" | "Restricted" | undefined =
      rawClass === "Restricted"
        ? "Restricted"
        : rawClass === "Confidential"
        ? "Confidential"
        : validModule === "report"
        ? "Confidential"
        : rawClass === "Internal"
        ? "Internal"
        : undefined;

    const stored = await storePrivateFile({
      workspaceId: ws.workspaceId,
      ownerUserId: auth.user.userId,
      sourceModule: validModule,
      sourceRecordId,
      fileName: validated.safeName,
      mimeType: validated.mime,
      ext: validated.ext,
      buffer,
      dataClassification: validClass,
    });

    await logAudit(
      auth.user.userId,
      "PRIVATE_FILE_UPLOADED",
      { fileId: stored.id, name: stored.safe_name, bytes: stored.size_bytes, provider: stored.storage_provider },
      { actorName: auth.user.name, module: "connect_files", recordRef: stored.id, outcome: "SUCCESS" }
    );

    return NextResponse.json(
      {
        file: {
          id: stored.id,
          name: stored.safe_name,
          mimeType: stored.mime_type,
          ext: stored.file_ext,
          sizeBytes: Number(stored.size_bytes),
          malwareScanStatus: stored.malware_scan_status,
          createdAt: stored.created_at,
        },
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("Private file upload error:", err?.message || err);
    return NextResponse.json({ error: err?.message || "Failed to store file." }, { status: 500 });
  }
}
