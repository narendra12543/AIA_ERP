import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit, verifyStepUpAuthorization } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  ensureMobilePlatformSchema,
  getMobileSecurityPolicy,
  signCloudinaryAuthenticatedReleaseUpload,
  storeCloudinaryAuthenticatedReleaseArtifact,
  storeLocalPrivateReleaseArtifact,
} from "@/lib/mobile-platform";
import {
  buildVersionedReleaseObjectPath,
  createSupabaseSignedUploadUrl,
  isValidReleaseObjectPath,
  uploadSupabaseReleaseBufferDirect,
  verifySupabaseUploadedReleaseArtifact,
} from "@/lib/supabase-storage";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json(
      { error: "Complete account onboarding and password setup before opening Mobile Applications." },
      { status: 403 }
    );
  }

  try {
    await initDb();
    await ensureMobilePlatformSchema();
    const canAdmin =
      hasPermission(auth.user, "security.manage") ||
      hasPermission(auth.user, "users.manage");
    const scope = (req.nextUrl.searchParams.get("scope") || "self").toLowerCase();

    const [releasesRes, myAuthRes, myDownloadsRes, myDevicesRes, policy] = await Promise.all([
      query(
        canAdmin && scope === "admin"
          ? `SELECT id, platform, version_name, build_number, min_supported_version, min_supported_build,
                    status, release_notes, checksum_sha256, signing_cert_sha256, signing_subject,
                    storage_provider, file_size_bytes, is_latest, created_by, created_at, updated_at
             FROM mobile_app_releases
             ORDER BY platform ASC, build_number DESC, created_at DESC`
          : `SELECT id, platform, version_name, build_number, min_supported_version, min_supported_build,
                    status, release_notes, checksum_sha256, signing_cert_sha256, signing_subject,
                    storage_provider, file_size_bytes, is_latest, created_at
             FROM mobile_app_releases
             WHERE status = 'active'
             ORDER BY platform ASC, is_latest DESC, build_number DESC`,
        []
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT id, user_id, platform, status, request_note, requested_at, authorized_by,
                authorized_at, expires_at, revoked_by, revoked_at, revocation_reason,
                download_count, last_downloaded_at, updated_at
         FROM mobile_download_authorizations
         WHERE user_id = $1
         ORDER BY updated_at DESC`,
        [auth.user.userId]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT e.id, e.release_id, e.platform, e.version_name, e.ip_approx, e.created_at
         FROM mobile_download_events e
         WHERE e.user_id = $1
         ORDER BY e.created_at DESC
         LIMIT 25`,
        [auth.user.userId]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT id, device_name, browser, os, platform, device_model, device_manufacturer,
                os_version, app_version, build_number, approval_status, attestation_type,
                approved_at, first_login_at, last_activity_at, expires_at, deactivated_at
         FROM trusted_devices
         WHERE user_id = $1
         ORDER BY last_activity_at DESC`,
        [auth.user.userId]
      ).catch(() => ({ rows: [] })),
      getMobileSecurityPolicy(),
    ]);

    // Auto-expire elapsed download authorizations on read so status is always accurate
    const myAuthorizations = (myAuthRes?.rows || []).map((a: any) => {
      if (a.status === "Approved" && a.expires_at && new Date(a.expires_at).getTime() <= Date.now()) {
        void query(
          `UPDATE mobile_download_authorizations SET status = 'Expired', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [a.id]
        ).catch(() => {});
        return { ...a, status: "Expired" };
      }
      return a;
    });

    const isPlatformApproved = (plat: string) =>
      myAuthorizations.some(
        (a: any) =>
          a.status === "Approved" &&
          (a.platform === plat || a.platform === "all") &&
          (!a.expires_at || new Date(a.expires_at).getTime() > Date.now())
      );

    // Server-side authorization gate: hide installer metadata/controls from unauthorized employees
    const visibleReleases =
      canAdmin && scope === "admin"
        ? releasesRes?.rows || []
        : (releasesRes?.rows || []).filter((r: any) => isPlatformApproved(String(r.platform || "")));

    let adminData: Record<string, any> | null = null;
    if (canAdmin && scope === "admin") {
      const [allAuthRes, allEventsRes, usersRes] = await Promise.all([
        query(
          `SELECT a.*, u.email, u.name, u.role, u.department_id,
                  ep.employee_id, d.name AS dept_name
           FROM mobile_download_authorizations a
           JOIN users u ON u.id = a.user_id
           LEFT JOIN employee_profiles ep ON ep.user_id = u.id
           LEFT JOIN departments d ON d.id = u.department_id
           ORDER BY CASE WHEN a.status = 'Pending Request' THEN 0 ELSE 1 END, a.updated_at DESC
           LIMIT 250`,
          []
        ).catch(() => ({ rows: [] })),
        query(
          `SELECT e.*, u.email, u.name
           FROM mobile_download_events e
           JOIN users u ON u.id = e.user_id
           ORDER BY e.created_at DESC
           LIMIT 100`,
          []
        ).catch(() => ({ rows: [] })),
        query(
          `SELECT u.id, u.name, u.email, u.role, u.status, ep.employee_id
           FROM users u
           LEFT JOIN employee_profiles ep ON ep.user_id = u.id
           WHERE u.status = 'active'
           ORDER BY u.name ASC`,
          []
        ).catch(() => ({ rows: [] })),
      ]);
      adminData = {
        authorizations: allAuthRes?.rows || [],
        downloadEvents: allEventsRes?.rows || [],
        activeEmployees: usersRes?.rows || [],
      };
    }

    return NextResponse.json({
      releases: visibleReleases,
      myAuthorizations,
      myDownloads: myDownloadsRes?.rows || [],
      myDevices: myDevicesRes?.rows || [],
      policy,
      canAdmin,
      admin: adminData,
    });
  } catch (err: any) {
    console.error("Mobile releases GET failed:", err?.message || err);
    return NextResponse.json({ error: "Failed to load Application Center." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden CSRF origin." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session cannot modify mobile releases." }, { status: 403 });
  }

  await initDb();
  await ensureMobilePlatformSchema();

  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const canAdmin =
      hasPermission(auth.user, "security.manage") ||
      hasPermission(auth.user, "users.manage");
    if (!canAdmin) {
      return NextResponse.json({ error: "Forbidden: Administrator privileges required." }, { status: 403 });
    }
    const stepOk = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);
    if (!stepOk) {
      return NextResponse.json(
        { error: "Fresh strong verification required before uploading a private binary release.", code: "STEP_UP_REQUIRED" },
        { status: 403 }
      );
    }

    const fd = await req.formData();
    const file = fd.get("file") as File | null;
    const platform = String(fd.get("platform") || "android").toLowerCase();
    const versionName = String(fd.get("versionName") || "1.0.0").trim().slice(0, 40);
    const buildNumber = Math.max(1, Number(fd.get("buildNumber") || 1) || 1);
    const minVersion = String(fd.get("minSupportedVersion") || versionName).trim().slice(0, 40);
    const minBuild = Math.max(1, Number(fd.get("minSupportedBuild") || 1) || 1);
    const releaseNotes = String(fd.get("releaseNotes") || "").trim().slice(0, 3000);
    const signingSubject = String(fd.get("signingSubject") || "AVEN Industrial Automation Private Release Key").trim().slice(0, 200);
    const signingCertSha256 = String(fd.get("signingCertSha256") || "").trim().slice(0, 128);

    if (platform !== "android" && platform !== "ios") {
      return NextResponse.json({ error: "Binary upload supports platform android or ios only." }, { status: 400 });
    }
    if (!file) {
      return NextResponse.json({ error: "Release package file is required." }, { status: 400 });
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const requestedProvider = String(fd.get("storageProvider") || "").trim();
    const storageProvider =
      requestedProvider === "local_private"
        ? "local_private"
        : requestedProvider === "cloudinary_authenticated"
        ? "cloudinary_authenticated"
        : "supabase_private";
    if (storageProvider === "cloudinary_authenticated" && platform === "android") {
      return NextResponse.json(
        { error: "Cloudinary rejects .apk files. Select Supabase Private Storage for Android APK releases." },
        { status: 400 }
      );
    }

    const releaseId = `mrel_${platform}_${buildNumber}_${crypto.randomBytes(4).toString("hex")}`;
    let artifactRef = "";
    let checksumSha256 = "";
    let fileSizeBytes = buf.length;

    if (storageProvider === "supabase_private") {
      const objectPath = buildVersionedReleaseObjectPath({ platform, versionName, buildNumber, releaseId });
      const up = await uploadSupabaseReleaseBufferDirect({ objectPath, platform, buffer: buf });
      if (!up.ok) {
        const fail = up as { status?: number; error?: string };
        return NextResponse.json({ error: fail.error || "Supabase upload failed." }, { status: fail.status || 502 });
      }
      artifactRef = up.objectPath;
      checksumSha256 = up.checksumSha256;
      fileSizeBytes = up.fileSizeBytes;
    } else if (storageProvider === "cloudinary_authenticated") {
      const stored = await storeCloudinaryAuthenticatedReleaseArtifact({ releaseId, platform, buffer: buf });
      artifactRef = stored.artifactRef;
      checksumSha256 = stored.checksumSha256;
      fileSizeBytes = stored.fileSizeBytes;
    } else {
      const stored = await storeLocalPrivateReleaseArtifact({ releaseId, platform, versionName, buffer: buf });
      artifactRef = stored.artifactRef;
      checksumSha256 = stored.checksumSha256;
      fileSizeBytes = stored.fileSizeBytes;
    }

    await query(
      `UPDATE mobile_app_releases SET is_latest = false WHERE platform = $1`,
      [platform]
    ).catch(() => {});

    await query(
      `INSERT INTO mobile_app_releases (
         id, platform, version_name, build_number, min_supported_version, min_supported_build,
         status, release_notes, checksum_sha256, signing_cert_sha256, signing_subject,
         storage_provider, artifact_ref, file_size_bytes, is_latest, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$8,$9,$10,$11,$12,$13,true,$14)`,
      [
        releaseId,
        platform,
        versionName,
        buildNumber,
        minVersion,
        minBuild,
        releaseNotes,
        checksumSha256,
        signingCertSha256,
        signingSubject,
        storageProvider,
        artifactRef,
        fileSizeBytes,
        auth.user.email,
      ]
    );

    await logAudit(
      auth.user.userId,
      "MOBILE_RELEASE_PUBLISHED",
      { releaseId, platform, versionName, buildNumber, storageProvider, checksum: checksumSha256 },
      { actorName: auth.user.name, module: "security", recordRef: releaseId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, releaseId, storageProvider, checksumSha256 }, { status: 201 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim();

  if (action === "request_access") {
    const rawPlat = String(body.platform || "android").toLowerCase();
    const platform = rawPlat === "ios" || rawPlat === "all" ? rawPlat : "android";
    const note = String(body.requestNote || "").trim().slice(0, 500);

    const existing = await query(
      `SELECT id, status FROM mobile_download_authorizations WHERE user_id = $1 AND platform = $2 LIMIT 1`,
      [auth.user.userId, platform]
    ).catch(() => null);

    if (existing?.rows?.[0]?.status === "Approved") {
      return NextResponse.json({ success: true, status: "Approved", message: "Download permission is already active." });
    }

    const authId = existing?.rows?.[0]?.id || `mdla_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    await query(
      `INSERT INTO mobile_download_authorizations (id, user_id, platform, status, request_note, requested_at, updated_at)
       VALUES ($1, $2, $3, 'Pending Request', $4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT (user_id, platform) DO UPDATE SET
         status = CASE
           WHEN mobile_download_authorizations.status = 'Approved' THEN 'Approved'
           ELSE 'Pending Request'
         END,
         request_note = EXCLUDED.request_note,
         requested_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP`,
      [authId, auth.user.userId, platform, note]
    );

    await logAudit(
      auth.user.userId,
      "MOBILE_ACCESS_REQUESTED",
      { platform, note },
      { actorName: auth.user.name, module: "security", recordRef: authId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, status: "Pending Request", authorizationId: authId });
  }

  const canAdmin =
    hasPermission(auth.user, "security.manage") ||
    hasPermission(auth.user, "users.manage");
  if (!canAdmin) {
    return NextResponse.json({ error: "Forbidden: Administrator privileges required." }, { status: 403 });
  }

  if (
    [
      "register_release",
      "sign_supabase_upload",
      "sign_cloudinary_upload",
      "withdraw_release",
      "reactivate_release",
      "grant_download",
      "revoke_download",
    ].includes(action)
  ) {
    const stepOk = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);
    if (!stepOk) {
      return NextResponse.json(
        { error: "Fresh strong verification required for release and download authorization controls.", code: "STEP_UP_REQUIRED" },
        { status: 403 }
      );
    }
  }

  if (action === "sign_supabase_upload") {
    const platform = String(body.platform || "android").toLowerCase();
    if (platform !== "android" && platform !== "ios") {
      return NextResponse.json({ error: "Direct upload supports android or ios only." }, { status: 400 });
    }
    const versionName = String(body.versionName || "1.0.0").trim().slice(0, 40);
    const buildNumber = Math.max(1, Number(body.buildNumber || 1) || 1);
    const releaseId = `mrel_${platform}_${buildNumber}_${crypto.randomBytes(4).toString("hex")}`;
    const objectPath = buildVersionedReleaseObjectPath({ platform, versionName, buildNumber, releaseId });
    const signed = await createSupabaseSignedUploadUrl({ objectPath });
    if (!signed.ok) {
      const fail = signed as { status?: number; error?: string };
      return NextResponse.json({ error: fail.error || "Supabase upload signing failed." }, { status: fail.status || 503 });
    }
    return NextResponse.json({
      success: true,
      releaseId,
      objectPath: signed.objectPath,
      uploadUrl: signed.uploadUrl,
      token: signed.token,
      storageProvider: "supabase_private",
    });
  }

  if (action === "sign_cloudinary_upload") {
    const platform = String(body.platform || "android").toLowerCase();
    if (platform === "android") {
      return NextResponse.json(
        { error: "Cloudinary rejects .apk files. Use Supabase Private Storage (`sign_supabase_upload`) for Android APKs." },
        { status: 400 }
      );
    }
    if (platform !== "android" && platform !== "ios") {
      return NextResponse.json({ error: "Direct upload supports android or ios only." }, { status: 400 });
    }
    const buildNumber = Math.max(1, Number(body.buildNumber || 1) || 1);
    const releaseId = `mrel_${platform}_${buildNumber}_${crypto.randomBytes(4).toString("hex")}`;
    const signed = signCloudinaryAuthenticatedReleaseUpload({ releaseId, platform });
    if (!signed.ok) {
      const fail = signed as { error?: string };
      return NextResponse.json({ error: fail.error || "Cloudinary signing failed." }, { status: 503 });
    }
    return NextResponse.json({
      success: true,
      releaseId,
      cloudName: signed.cloudName,
      apiKey: signed.apiKey,
      timestamp: signed.timestamp,
      signature: signed.signature,
      publicId: signed.publicId,
      type: signed.type,
      resourceType: signed.resourceType,
      uploadUrl: signed.uploadUrl,
    });
  }

  if (action === "grant_download") {
    const targetUserId = String(body.userId || "").trim();
    const rawPlat = String(body.platform || "android").toLowerCase();
    const platform = rawPlat === "ios" || rawPlat === "all" ? rawPlat : "android";
    const expiresDaysRaw = Number(body.expiresInDays || 0);
    const expiresAt =
      Number.isFinite(expiresDaysRaw) && expiresDaysRaw > 0
        ? new Date(Date.now() + Math.min(365, expiresDaysRaw) * 86400_000).toISOString()
        : null;

    if (!targetUserId) {
      return NextResponse.json({ error: "userId is required." }, { status: 400 });
    }
    const authId = `mdla_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    await query(
      `INSERT INTO mobile_download_authorizations (
         id, user_id, platform, status, authorized_by, authorized_at, expires_at,
         revoked_by, revoked_at, revocation_reason, updated_at
       )
       VALUES ($1, $2, $3, 'Approved', $4, CURRENT_TIMESTAMP, $5, NULL, NULL, '', CURRENT_TIMESTAMP)
       ON CONFLICT (user_id, platform) DO UPDATE SET
         status = 'Approved',
         authorized_by = EXCLUDED.authorized_by,
         authorized_at = CURRENT_TIMESTAMP,
         expires_at = EXCLUDED.expires_at,
         revoked_by = NULL,
         revoked_at = NULL,
         revocation_reason = '',
         updated_at = CURRENT_TIMESTAMP`,
      [authId, targetUserId, platform, auth.user.email, expiresAt]
    );
    await logAudit(
      auth.user.userId,
      "MOBILE_DOWNLOAD_AUTHORIZED",
      { targetUserId, platform, expiresAt },
      { actorName: auth.user.name, module: "security", recordRef: targetUserId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  }

  if (action === "revoke_download") {
    const targetUserId = String(body.userId || "").trim();
    const authId = String(body.authorizationId || "").trim();
    const reason = String(body.reason || "Revoked by Administrator").trim().slice(0, 300);
    if (!targetUserId && !authId) {
      return NextResponse.json({ error: "authorizationId or userId is required." }, { status: 400 });
    }
    if (authId) {
      await query(
        `UPDATE mobile_download_authorizations
         SET status = 'Revoked', revoked_by = $1, revoked_at = CURRENT_TIMESTAMP, revocation_reason = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [auth.user.email, reason, authId]
      );
    } else {
      await query(
        `UPDATE mobile_download_authorizations
         SET status = 'Revoked', revoked_by = $1, revoked_at = CURRENT_TIMESTAMP, revocation_reason = $2, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $3`,
        [auth.user.email, reason, targetUserId]
      );
    }
    await logAudit(
      auth.user.userId,
      "MOBILE_DOWNLOAD_REVOKED",
      { targetUserId, authId, reason },
      { actorName: auth.user.name, module: "security", recordRef: authId || targetUserId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  }

  if (action === "register_release") {
    const platform = String(body.platform || "android").toLowerCase();
    if (!["android", "ios", "ios_pwa"].includes(platform)) {
      return NextResponse.json({ error: "Unsupported release platform." }, { status: 400 });
    }
    const versionName = String(body.versionName || "1.0.0").trim().slice(0, 40);
    const buildNumber = Math.max(1, Number(body.buildNumber || 1) || 1);
    const minSupportedVersion = String(body.minSupportedVersion || versionName).trim().slice(0, 40);
    const minSupportedBuild = Math.max(1, Number(body.minSupportedBuild || 1) || 1);
    const releaseNotes = String(body.releaseNotes || "").trim().slice(0, 3000);
    const signingCertSha256 = String(body.signingCertSha256 || "").trim().slice(0, 128);
    const signingSubject = String(body.signingSubject || "").trim().slice(0, 240);
    const storageProvider = String(body.storageProvider || "supabase_private").trim().slice(0, 40);
    const artifactRef = String(body.artifactRef || "").trim();
    let checksumSha256 = String(body.checksumSha256 || "").trim().slice(0, 128);
    let fileSizeBytes = Math.max(0, Number(body.fileSizeBytes || 0) || 0);

    if (storageProvider === "supabase_private") {
      if (platform !== "android" && platform !== "ios") {
        return NextResponse.json({ error: "Supabase private storage supports android or ios releases." }, { status: 400 });
      }
      if (!isValidReleaseObjectPath(artifactRef, platform)) {
        return NextResponse.json(
          { error: "Invalid Supabase release object path format.", code: "INVALID_OBJECT_PATH" },
          { status: 400 }
        );
      }
      const dupRef = await query(
        `SELECT id FROM mobile_app_releases WHERE storage_provider = 'supabase_private' AND artifact_ref = $1 LIMIT 1`,
        [artifactRef]
      ).catch(() => null);
      if (dupRef?.rows?.[0]?.id) {
        return NextResponse.json(
          { error: "Duplicate artifact reference is already registered.", code: "DUPLICATE_OBJECT_REF" },
          { status: 409 }
        );
      }
      const verified = await verifySupabaseUploadedReleaseArtifact({
        objectPath: artifactRef,
        platform,
        expectedSha256: checksumSha256 || undefined,
        expectedSizeBytes: fileSizeBytes || undefined,
      });
      if (!verified.ok) {
        const fail = verified as { status?: number; code?: string; error?: string };
        return NextResponse.json(
          { error: fail.error || "Uploaded binary failed server-side integrity verification.", code: fail.code || "UPLOAD_VERIFICATION_FAILED" },
          { status: fail.status || 422 }
        );
      }
      checksumSha256 = verified.checksumSha256;
      fileSizeBytes = verified.fileSizeBytes;
    } else if (storageProvider === "cloudinary_authenticated") {
      if (platform === "android") {
        return NextResponse.json(
          { error: "Cloudinary rejects .apk files. Use Supabase Private Storage for Android releases." },
          { status: 400 }
        );
      }
      if (!artifactRef.startsWith("aven360_private_releases/")) {
        return NextResponse.json(
          { error: "Cloudinary private releases must reside in the authenticated private release folder." },
          { status: 400 }
        );
      }
    }
    if (storageProvider === "github_private" && artifactRef && !/^https:\/\/api\.github\.com\//i.test(artifactRef)) {
      return NextResponse.json(
        { error: "Private GitHub releases must reference an authenticated api.github.com release asset URL." },
        { status: 400 }
      );
    }

    const releaseId = `mrel_${platform}_${buildNumber}_${crypto.randomBytes(4).toString("hex")}`;
    await query(`UPDATE mobile_app_releases SET is_latest = false WHERE platform = $1`, [platform]).catch(() => {});
    await query(
      `INSERT INTO mobile_app_releases (
         id, platform, version_name, build_number, min_supported_version, min_supported_build,
         status, release_notes, checksum_sha256, signing_cert_sha256, signing_subject,
         storage_provider, artifact_ref, file_size_bytes, is_latest, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$8,$9,$10,$11,$12,$13,true,$14)`,
      [
        releaseId,
        platform,
        versionName,
        buildNumber,
        minSupportedVersion,
        minSupportedBuild,
        releaseNotes,
        checksumSha256,
        signingCertSha256,
        signingSubject,
        storageProvider,
        artifactRef,
        fileSizeBytes,
        auth.user.email,
      ]
    );
    await logAudit(
      auth.user.userId,
      "MOBILE_RELEASE_PUBLISHED",
      { releaseId, platform, versionName, buildNumber, storageProvider },
      { actorName: auth.user.name, module: "security", recordRef: releaseId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, releaseId }, { status: 201 });
  }

  if (action === "withdraw_release" || action === "reactivate_release") {
    const releaseId = String(body.releaseId || "").trim();
    if (!releaseId) return NextResponse.json({ error: "releaseId is required." }, { status: 400 });
    const nextStatus = action === "withdraw_release" ? "withdrawn" : "active";
    await query(
      `UPDATE mobile_app_releases SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [nextStatus, releaseId]
    );
    await logAudit(
      auth.user.userId,
      action === "withdraw_release" ? "MOBILE_RELEASE_WITHDRAWN" : "MOBILE_RELEASE_REACTIVATED",
      { releaseId, status: nextStatus },
      { actorName: auth.user.name, module: "security", recordRef: releaseId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Unsupported mobile release action." }, { status: 400 });
}
