import fs from "fs";
import path from "path";

let cachedBrowser: any = null;
let cachedLaunchConfig: { executablePath: string; args: string[]; headless: boolean | "shell" } | null = null;
const localAssetCache = new Map<string, string>();
const ALLOWED_REMOTE_HOSTS = new Set(["res.cloudinary.com"]);

function isAllowedRemoteAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
      host.startsWith("[")
    ) {
      return false;
    }
    if (ALLOWED_REMOTE_HOSTS.has(host) || host.endsWith(".cloudinary.com")) return true;
    const appHost = process.env.VERCEL_URL?.toLowerCase();
    if (appHost && host === appHost) return true;
    if (process.env.NEXT_PUBLIC_APP_URL) {
      try {
        if (host === new URL(process.env.NEXT_PUBLIC_APP_URL).hostname.toLowerCase()) return true;
      } catch {}
    }
    return false;
  } catch {
    return false;
  }
}

export async function inlineSafePdfAssets(html: string): Promise<string> {
  const cleanHtml = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

  const publicDirs = [
    path.join(process.cwd(), "public"),
    path.join(process.cwd(), "nextjs-app", "public"),
  ];
  const srcMatches = Array.from(cleanHtml.matchAll(/src=["']([^"']+)["']/gi));
  const replacements = new Map<string, string>();

  await Promise.all(
    Array.from(new Set(srcMatches.map((m) => m[1]))).map(async (origSrc) => {
      if (!origSrc || origSrc.startsWith("data:")) return;
      const localMatch = origSrc.match(/^(?:https?:\/\/[^\/]+)?\/?(assets\/[^?#]+)/i);
      if (localMatch) {
        const relAsset = localMatch[1].replace(/\\/g, "/");
        if (relAsset.includes("..")) return;
        if (localAssetCache.has(relAsset)) {
          replacements.set(origSrc, localAssetCache.get(relAsset)!);
          return;
        }
        for (const baseDir of publicDirs) {
          const resolvedBase = path.resolve(baseDir);
          const fullPath = path.resolve(resolvedBase, relAsset);
          if (!fullPath.startsWith(resolvedBase + path.sep)) continue;
          if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            const ext = path.extname(fullPath).toLowerCase();
            const mime =
              ext === ".jpg" || ext === ".jpeg"
                ? "image/jpeg"
                : ext === ".svg"
                ? "image/svg+xml"
                : ext === ".webp"
                ? "image/webp"
                : "image/png";
            const dataUrl = `data:${mime};base64,${fs.readFileSync(fullPath).toString("base64")}`;
            if (localAssetCache.size < 25) localAssetCache.set(relAsset, dataUrl);
            replacements.set(origSrc, dataUrl);
            return;
          }
        }
        return;
      }
      if (origSrc.startsWith("https://") && isAllowedRemoteAssetUrl(origSrc)) {
        try {
          const res = await fetch(origSrc, { method: "GET", redirect: "error", signal: AbortSignal.timeout(5000) });
          if (!res.ok) return;
          const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
          if (!["image/png", "image/jpeg", "image/jpg", "image/webp", "image/svg+xml"].includes(ct)) return;
          const buf = await res.arrayBuffer();
          if (buf.byteLength === 0 || buf.byteLength > 5 * 1024 * 1024) return;
          replacements.set(origSrc, `data:${ct};base64,${Buffer.from(buf).toString("base64")}`);
        } catch {}
      }
    })
  );

  return cleanHtml.replace(/src=["']([^"']+)["']/gi, (match, srcVal) => {
    if (!srcVal || srcVal.startsWith("data:")) return match;
    const rep = replacements.get(srcVal);
    return rep ? `src="${rep}"` : `src=""`;
  });
}

async function resolveLaunchConfig() {
  if (cachedLaunchConfig && (cachedLaunchConfig.executablePath === "" || fs.existsSync(cachedLaunchConfig.executablePath))) {
    return cachedLaunchConfig;
  }
  const defaultArgs = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--font-render-hinting=none",
  ];
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    cachedLaunchConfig = { executablePath: process.env.CHROME_PATH, args: defaultArgs, headless: true };
    return cachedLaunchConfig;
  }
  if (process.platform === "win32") {
    for (const p of [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    ]) {
      if (fs.existsSync(p)) {
        cachedLaunchConfig = { executablePath: p, args: defaultArgs, headless: true };
        return cachedLaunchConfig;
      }
    }
  }
  if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
    for (const p of ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
      if (fs.existsSync(p)) {
        cachedLaunchConfig = { executablePath: p, args: defaultArgs, headless: true };
        return cachedLaunchConfig;
      }
    }
  }
  try {
    const chromium = (await import("@sparticuz/chromium")).default;
    chromium.setGraphicsMode = false;
    const executablePath = await chromium.executablePath();
    if (executablePath) {
      cachedLaunchConfig = { executablePath, args: chromium.args, headless: "shell" };
      return cachedLaunchConfig;
    }
  } catch {}
  return { executablePath: "", args: defaultArgs, headless: true as const };
}

export async function renderHtmlToPdfBuffer(
  rawHtml: string,
  opts: {
    landscape?: boolean;
    preferCSSPageSize?: boolean;
    marginMm?: { top: string; right: string; bottom: string; left: string };
    displayHeaderFooter?: boolean;
    headerTemplate?: string;
    footerTemplate?: string;
  } = {}
): Promise<Buffer> {
  const puppeteer = (await import("puppeteer-core")).default;
  const cfg = await resolveLaunchConfig();
  if (!cfg.executablePath) {
    throw new Error("Chromium executable unavailable for vector PDF generation.");
  }
  if (!cachedBrowser || !cachedBrowser.connected) {
    cachedBrowser = await puppeteer.launch({
      executablePath: cfg.executablePath,
      headless: cfg.headless,
      args: cfg.args,
    });
    cachedBrowser.on("disconnected", () => {
      cachedBrowser = null;
    });
  }

  const html = await inlineSafePdfAssets(rawHtml);
  const page = await cachedBrowser.newPage();
  try {
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", (req: any) => {
      const url = req.url();
      if (url === "about:blank" || url.startsWith("data:") || url.startsWith("blob:")) req.continue();
      else req.abort();
    });
    await page.setViewport({ width: opts.landscape ? 1123 : 794, height: opts.landscape ? 794 : 1123, deviceScaleFactor: 2 });
    await page.setContent(html, { waitUntil: ["domcontentloaded", "load"], timeout: 20000 });
    await page.evaluate(() => document.fonts?.ready).catch(() => {});
    const pdfUint8 = await page.pdf({
      format: "A4",
      landscape: Boolean(opts.landscape),
      printBackground: true,
      preferCSSPageSize: opts.preferCSSPageSize ?? false,
      displayHeaderFooter: Boolean(opts.displayHeaderFooter),
      headerTemplate: opts.headerTemplate || "<span></span>",
      footerTemplate: opts.footerTemplate || "<span></span>",
      margin: opts.marginMm || { top: "0mm", right: "0mm", bottom: "0mm", left: "0mm" },
    });
    const out = Buffer.from(pdfUint8);
    if (out.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("Invalid PDF signature generated.");
    }
    return out;
  } finally {
    await page.close().catch(() => {});
  }
}
