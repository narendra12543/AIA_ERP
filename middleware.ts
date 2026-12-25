import { NextRequest, NextResponse } from "next/server";

export const config = {
  matcher: ["/api/:path*"],
};

const CSRF_EXEMPT_PREFIXES = [
  "/api/mail/campaigns/webhook",
  "/api/mail/campaigns/unsubscribe",
  "/api/leads/unsubscribe",
  "/api/cron/",
];

const CAPACITOR_SHELL_ORIGINS = new Set([
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

function getAllowedProxyHostSet(reqHost: string): Set<string> {
  const allowed = new Set<string>();
  if (reqHost) allowed.add(reqHost.toLowerCase());
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXTAUTH_URL,
    process.env.ALLOWED_APP_ORIGIN,
    ...(process.env.TRUSTED_APP_ORIGINS || "").split(","),
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
  ];
  for (const raw of candidates) {
    const t = String(raw || "").trim();
    if (!t) continue;
    try {
      allowed.add(new URL(t).host.toLowerCase());
    } catch {}
  }
  return allowed;
}

function resolveTrustedEdgeHost(req: NextRequest): string {
  const rawDirectHost = (req.headers.get("host") || "").split(",")[0].trim().toLowerCase();
  const isTrustedProxy = Boolean(req.headers.get("x-vercel-id")) || process.env.TRUST_PROXY_HEADERS === "true";
  const rawForwarded = (req.headers.get("x-forwarded-host") || "").split(",")[0].trim().toLowerCase();
  if (isTrustedProxy && rawForwarded) {
    const allowed = getAllowedProxyHostSet(rawDirectHost);
    const fwdHostOnly = rawForwarded.split(":")[0];
    const isLocalProxy = fwdHostOnly === "localhost" || fwdHostOnly === "127.0.0.1";
    if (allowed.has(rawForwarded) || (!process.env.VERCEL && isLocalProxy)) {
      return rawForwarded;
    }
  }
  return rawDirectHost;
}

function hasEdgeDeviceAndSessionProof(req: NextRequest): boolean {
  const hasAuthCred = Boolean(
    req.headers.get("authorization")?.startsWith("Bearer ") ||
      req.headers.get("x-tab-session")?.trim() ||
      req.cookies.get("aven_session")?.value
  );
  if (!hasAuthCred) return false;
  const hasDeviceToken = Boolean(
    req.headers.get("x-aven-device-token")?.trim() ||
      req.cookies.get("aven_device")?.value ||
      Array.from(req.cookies.getAll()).some((c) => c.name.startsWith("aven_device_") && Boolean(c.value))
  );
  return hasDeviceToken;
}

function isCsrfValidEdge(req: NextRequest): boolean {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;

  const pathname = req.nextUrl.pathname;
  if (CSRF_EXEMPT_PREFIXES.some((p) => pathname.startsWith(p))) return true;

  // Native mobile Bearer requests are exempt from cookie CSRF (token verified server-side)
  if (pathname.startsWith("/api/mobile/") && req.headers.get("authorization")?.startsWith("Bearer ")) {
    return true;
  }

  const host = resolveTrustedEdgeHost(req);
  if (!host) return false;

  const origin = req.headers.get("origin");
  const normalizedOrigin = origin ? origin.trim().toLowerCase() : "";
  const isSameOriginLocalhost = Boolean(origin && (() => {
    try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
  })());
  const isCapacitorShell = Boolean(normalizedOrigin && CAPACITOR_SHELL_ORIGINS.has(normalizedOrigin) && !isSameOriginLocalhost);
  const capacitorPrefilterOk = isCapacitorShell && hasEdgeDeviceAndSessionProof(req);

  const secFetchSite = (req.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (secFetchSite === "cross-site" && !capacitorPrefilterOk) return false;

  if (origin) {
    if (capacitorPrefilterOk) return true;
    try {
      const parsed = new URL(origin);
      return parsed.host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      const parsed = new URL(referer);
      return parsed.host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  return true;
}

export async function middleware(req: NextRequest) {
  if (!isCsrfValidEdge(req)) {
    return NextResponse.json(
      { error: "Forbidden: Cross-site request blocked (CSRF protection)", code: "CSRF_BLOCKED" },
      { status: 403 }
    );
  }

  if (req.method !== "POST" || req.nextUrl.pathname !== "/api/export-pdf") {
    return NextResponse.next();
  }

  let bodyText = "";
  try {
    bodyText = await req.clone().text();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const guardHeaders = new Headers();
  guardHeaders.set("Content-Type", "application/json");
  const cookie = req.headers.get("cookie");
  if (cookie) guardHeaders.set("cookie", cookie);
  const tabSession = req.headers.get("x-tab-session");
  if (tabSession) guardHeaders.set("x-tab-session", tabSession);

  try {
    const guardUrl = new URL("/api/purchase-orders/authorize-export", req.nextUrl.origin);
    const guardRes = await fetch(guardUrl, {
      method: "POST",
      headers: guardHeaders,
      body: bodyText,
    });

    if (!guardRes.ok) {
      const errBody = await guardRes.text();
      return new NextResponse(errBody || JSON.stringify({ error: "Forbidden" }), {
        status: guardRes.status,
        headers: { "Content-Type": "application/json" },
      });
    }
  } catch {
    return NextResponse.json(
      { error: "Authorization guard unavailable." },
      { status: 503 }
    );
  }

  return NextResponse.next();
}
