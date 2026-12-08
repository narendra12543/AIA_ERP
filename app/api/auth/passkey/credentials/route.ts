import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { withTransaction } from "@/lib/db-integrity";
import {
  authenticateRequest,
  createSecurityAlert,
  extractTrustedIp,
  logAudit,
  verifyStepUpAuthorization,
} from "@/lib/auth";
import { isPrivilegedAccount } from "@/lib/webauthn";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const session = auth.user;
    const [uRes, pkRes] = await Promise.all([
      query(
        `SELECT u.passkey_first_enabled, u.passkey_enrolled_at, u.mfa_enabled, u.mfa_recovery_hashes,
                u.role, u.permissions, r.slug AS role_slug, r.permissions AS role_permissions
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1 LIMIT 1`,
        [session.userId]
      ),
      query(
        `SELECT id, label, device_type, backed_up, device_bound, is_primary, is_backup,
                verified_at, last_used_at, revoked_at, revoke_reason, created_at
         FROM user_passkeys
         WHERE user_id = $1
         ORDER BY revoked_at IS NOT NULL ASC, is_primary DESC, created_at DESC`,
        [session.userId]
      ),
    ]);

    const userRow = uRes?.rows[0];
    const credentials = pkRes?.rows || [];
    const active = credentials.filter((c: any) => !c.revoked_at);
    const primaryVerified = active.some((c: any) => c.is_primary && c.verified_at);
    const backupVerified = active.some((c: any) => c.is_backup && c.verified_at);
    const recoveryHashes = Array.isArray(userRow?.mfa_recovery_hashes) ? userRow.mfa_recovery_hashes : [];
    const privileged = isPrivilegedAccount({
      role: userRow?.role || session.role,
      roleSlug: userRow?.role_slug || session.roleSlug,
      permissions:
        Array.isArray(userRow?.permissions) && userRow.permissions.length > 0
          ? userRow.permissions
          : session.permissions,
      rolePermissions: userRow?.role_permissions,
    });
    const stepUpValid = await verifyStepUpAuthorization(session, [
      "passkey_enroll",
      "security_admin",
    ]);

    return NextResponse.json({
      credentials,
      passkeyFirstEnabled: Boolean(userRow?.passkey_first_enabled),
      passkeyEnrolledAt: userRow?.passkey_enrolled_at || null,
      isPrivileged: privileged,
      stepUpValid,
      readiness: {
        primaryRegistered: active.some((c: any) => c.is_primary),
        primaryVerified,
        backupRegistered: active.some((c: any) => c.is_backup),
        backupVerified,
        mfaEnabled: Boolean(userRow?.mfa_enabled),
        recoveryCodesRemaining: recoveryHashes.length,
        canActivatePasskeyFirst: privileged
          ? primaryVerified && backupVerified
          : primaryVerified && (backupVerified || Boolean(userRow?.mfa_enabled)),
      },
    });
  } catch (err: any) {
    console.error("Credentials GET error:", err?.message || err);
    return NextResponse.json({ error: "Failed to load Passkey credentials." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const session = auth.user;
    const ip = extractTrustedIp(req);
    const body = await req.json();
    const action = String(body.action || "");

    if (session.onboardingRequired && (action === "activate_passkey_first" || action === "deactivate_passkey_first")) {
      return NextResponse.json(
        { error: "Complete mandatory security onboarding Step 6 via the onboarding wizard.", code: "ONBOARDING_REQUIRED" },
        { status: 403 }
      );
    }

    if (action === "rename") {
      const id = String(body.id || "");
      const label = String(body.label || "").trim().slice(0, 120);
      if (!id || !label) return NextResponse.json({ error: "Credential ID and label required." }, { status: 400 });
      await query(
        `UPDATE user_passkeys SET label = $1 WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL`,
        [label, id, session.userId]
      );
      return NextResponse.json({ success: true });
    }

    // Activation & deactivation require fresh step-up verification
    const stepUpOk = await verifyStepUpAuthorization(session, [
      "passkey_enroll",
      "security_admin",
      "sensitive_op",
    ]);
    if (!stepUpOk) {
      return NextResponse.json(
        { error: "Fresh strong verification required before changing Passkey policy.", code: "STEP_UP_REQUIRED" },
        { status: 403 }
      );
    }

    if (action === "activate_passkey_first") {
      if (session.onboardingRequired) {
        return NextResponse.json(
          { error: "Complete mandatory security onboarding Step 6 via the onboarding wizard.", code: "ONBOARDING_REQUIRED" },
          { status: 403 }
        );
      }
      const [uRes, pkRes] = await Promise.all([
        query(
          `SELECT u.role, u.permissions, u.mfa_enabled, r.slug AS role_slug, r.permissions AS role_permissions
           FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = $1 LIMIT 1`,
          [session.userId]
        ),
        query(
          `SELECT id, is_primary, is_backup, verified_at FROM user_passkeys WHERE user_id = $1 AND revoked_at IS NULL`,
          [session.userId]
        ),
      ]);
      const u = uRes?.rows[0];
      const active = pkRes?.rows || [];
      const privileged = isPrivilegedAccount({
        role: u?.role || session.role,
        roleSlug: u?.role_slug || session.roleSlug,
        permissions: Array.isArray(u?.permissions) && u.permissions.length > 0 ? u.permissions : session.permissions,
        rolePermissions: u?.role_permissions,
      });

      const primaryVerified = active.some((c: any) => c.is_primary && c.verified_at);
      const backupVerified = active.some((c: any) => c.is_backup && c.verified_at);
      if (!primaryVerified) {
        return NextResponse.json(
          { error: "Primary Passkey must be registered AND verified before activating Passkey-first login." },
          { status: 400 }
        );
      }
      if (privileged && !backupVerified) {
        return NextResponse.json(
          { error: "Privileged accounts require a verified Backup Passkey before activating Passkey-first login." },
          { status: 400 }
        );
      }
      if (!privileged && !backupVerified && !u?.mfa_enabled) {
        return NextResponse.json(
          { error: "Register a Backup Passkey or enable Authenticator MFA recovery before activating Passkey-first login." },
          { status: 400 }
        );
      }

      await query(
        `UPDATE users SET passkey_first_enabled = true, passkey_enrolled_at = COALESCE(passkey_enrolled_at, NOW()), updated_at = NOW() WHERE id = $1`,
        [session.userId]
      );
      await logAudit(session.userId, "PASSKEY_FIRST_ACTIVATED", { privileged, ip }, { actorName: session.name, module: "security", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, passkeyFirstEnabled: true });
    }

    if (action === "deactivate_passkey_first") {
      await query(`UPDATE users SET passkey_first_enabled = false, updated_at = NOW() WHERE id = $1`, [session.userId]);
      await logAudit(session.userId, "PASSKEY_FIRST_DEACTIVATED", { ip }, { actorName: session.name, module: "security", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, passkeyFirstEnabled: false });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (err: any) {
    console.error("Credentials POST error:", err?.message || err);
    return NextResponse.json({ error: "Credential action failed." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const session = auth.user;
    const ip = extractTrustedIp(req);
    const id = req.nextUrl.searchParams.get("id") || "";
    if (!id) {
      return NextResponse.json({ error: "Credential ID is required." }, { status: 400 });
    }

    const stepUpOk = await verifyStepUpAuthorization(session, [
      "security_admin",
      "sensitive_op",
      "passkey_enroll",
    ]);
    if (!stepUpOk) {
      return NextResponse.json(
        { error: "Fresh strong verification required before revoking a Passkey.", code: "STEP_UP_REQUIRED" },
        { status: 403 }
      );
    }

    const result = await withTransaction(async (client) => {
      const uRes = await client.query(
        `SELECT u.id, u.role, u.permissions, u.passkey_first_enabled, r.slug AS role_slug, r.permissions AS role_permissions
         FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = $1 FOR UPDATE OF u`,
        [session.userId]
      );
      const u = uRes.rows[0];
      const pkRes = await client.query(
        `SELECT id, credential_id, label, verified_at, revoked_at FROM user_passkeys WHERE user_id = $1 FOR UPDATE`,
        [session.userId]
      );
      const target = pkRes.rows.find((c: any) => c.id === id && !c.revoked_at);
      if (!target) {
        return { notFound: true };
      }

      const remainingActiveVerified = pkRes.rows.filter(
        (c: any) => c.id !== id && !c.revoked_at && c.verified_at
      );
      const privileged = isPrivilegedAccount({
        role: u?.role || session.role,
        roleSlug: u?.role_slug || session.roleSlug,
        permissions: Array.isArray(u?.permissions) && u.permissions.length > 0 ? u.permissions : session.permissions,
        rolePermissions: u?.role_permissions,
      });

      if ((u?.passkey_first_enabled || privileged) && remainingActiveVerified.length === 0 && target.verified_at) {
        throw new Error("LAST_USABLE_CREDENTIAL_PROTECTED");
      }

      await client.query(
        `UPDATE user_passkeys SET revoked_at = NOW(), revoked_by = $1, revoke_reason = 'User revoked' WHERE id = $2`,
        [session.email, id]
      );
      await client.query(`DELETE FROM sessions WHERE passkey_credential_id = $1`, [target.credential_id]);
      return { ok: true, label: target.label };
    });

    if ("notFound" in result) {
      return NextResponse.json({ error: "Passkey credential not found." }, { status: 404 });
    }

    void createSecurityAlert({
      severity: "warning",
      category: "passkey_revoked",
      title: "Passkey Credential Revoked",
      message: `${session.email} revoked Passkey "${result.label}".`,
      actorEmail: session.email,
      targetRef: id,
    });
    await logAudit(session.userId, "PASSKEY_REVOKED", { passkeyId: id, label: result.label, ip }, { actorName: session.name, module: "security", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    if (err?.message === "LAST_USABLE_CREDENTIAL_PROTECTED") {
      return NextResponse.json(
        {
          error: "Cannot remove the last verified Passkey while Passkey-first is active or for a privileged account. Add a backup Passkey or deactivate Passkey-first first.",
          code: "LAST_USABLE_CREDENTIAL_PROTECTED",
        },
        { status: 400 }
      );
    }
    console.error("Credentials DELETE error:", err?.message || err);
    return NextResponse.json({ error: "Failed to revoke Passkey." }, { status: 500 });
  }
}
