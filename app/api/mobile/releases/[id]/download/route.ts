import { NextRequest, NextResponse } from "next/server";
import { initDb } from "@/lib/db";
import { authenticateRequest, extractTrustedIp } from "@/lib/auth";
import { resolvePrivateReleaseDelivery } from "@/lib/mobile-platform";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json(
      { error: "Restricted session cannot download installers." },
      { status: 403 }
    );
  }

  await initDb();
  const { id } = await context.params;
  const releaseId = String(id || "").trim();
  if (!releaseId) {
    return NextResponse.json({ error: "Missing release ID." }, { status: 400 });
  }

  const delivered = await resolvePrivateReleaseDelivery({
    user: auth.user,
    releaseId,
    ipApprox: extractTrustedIp(req),
    userAgent: req.headers.get("user-agent") || "",
  });

  if (!delivered.ok) {
    const fail = delivered as { error?: string; code?: string; status?: number };
    return NextResponse.json(
      { error: fail.error || "Download unauthorized.", code: fail.code || "DOWNLOAD_DENIED" },
      { status: fail.status || 403 }
    );
  }

  if (delivered.mode === "redirect" && delivered.redirectUrl) {
    const res = NextResponse.redirect(delivered.redirectUrl, { status: 302 });
    res.headers.set("Cache-Control", "private, no-store, max-age=0");
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set("X-AVEN-Checksum-SHA256", delivered.checksumSha256);
    return res;
  }

  const bodyBytes = new Uint8Array(delivered.buffer || Buffer.alloc(0));
  return new NextResponse(bodyBytes, {
    status: 200,
    headers: {
      "Content-Type": delivered.contentType,
      "Content-Length": String(bodyBytes.byteLength),
      "Content-Disposition": `attachment; filename="${delivered.fileName}"`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-AVEN-Checksum-SHA256": delivered.checksumSha256,
    },
  });
}
