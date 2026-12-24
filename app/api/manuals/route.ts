import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const MANUAL_FILES: Record<"en" | "mr", { file: string; downloadName: string }> = {
  en: {
    file: "AVEN360_Official_User_Manual_EN.pdf",
    downloadName: "AVEN360_Official_User_Manual_EN.pdf",
  },
  mr: {
    file: "AVEN360_Official_User_Manual_MR.pdf",
    downloadName: "AVEN360_Official_User_Manual_MR.pdf",
  },
};

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const sp = req.nextUrl.searchParams;
  const langParam = String(sp.get("lang") || "en").trim().toLowerCase();
  const lang: "en" | "mr" = langParam === "mr" ? "mr" : "en";
  const download = sp.get("download") === "1";

  const entry = MANUAL_FILES[lang];
  const fullPath = path.join(process.cwd(), "docs", "manuals", entry.file);
  if (!fs.existsSync(fullPath)) {
    return NextResponse.json({ error: "Official user manual file is not present on server." }, { status: 404 });
  }

  const buffer = fs.readFileSync(fullPath);
  await logAudit(
    auth.user.userId,
    "USER_MANUAL_ACCESSED",
    { lang, download },
    { actorName: auth.user.name, module: "help", recordRef: entry.file, outcome: "SUCCESS" }
  ).catch(() => {});

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(buffer.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${entry.downloadName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
