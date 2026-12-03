import { NextRequest, NextResponse } from "next/server";
import { checkOriginCsrf, revokeSession } from "@/lib/auth";

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json(
      { error: "Forbidden: Cross-site logout request blocked (CSRF protection)", code: "CSRF_BLOCKED" },
      { status: 403 }
    );
  }

  try {
    const token =
      req.headers.get("x-tab-session") ||
      req.cookies.get("aven_session")?.value ||
      req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");

    if (token) {
      await revokeSession(token);
    }

    const res = NextResponse.json({ success: true, message: "Logged out successfully" });
    res.cookies.delete("aven_session");
    return res;
  } catch (err: any) {
    return NextResponse.json({ error: "Logout error" }, { status: 500 });
  }
}
