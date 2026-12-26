import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const geistSans = localFont({
  src: "./fonts/Geist-Variable.woff2",
  variable: "--font-geist-sans",
  display: "swap",
  weight: "100 900",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ECEEF2" },
    { media: "(prefers-color-scheme: dark)", color: "#080808" },
  ],
};

export const metadata: Metadata = {
  title: "Aven360 ERP — Enterprise Management System",
  description:
    "End-to-End Quotation, Proforma Invoice, Tax Invoice, and Purchase Order System for Aven Industrial Automation",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "AVEN360",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/icons/aven-icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/aven-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/icons/apple-touch-icon-180.png", sizes: "180x180", type: "image/png" }],
  },
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      nosnippet: true,
    },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${geistSans.variable} light`} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("aven_theme");var r=document.documentElement;if(t==="dark"){r.classList.remove("light");r.classList.add("dark");}else{r.classList.remove("dark");r.classList.add("light");}try{var ts=sessionStorage.getItem("aven_tab_session");if(ts){var p=JSON.parse(ts);if(p&&p.token&&p.expiresAt&&new Date(p.expiresAt).getTime()>Date.now()){window.__avenSessionBoot={token:p.token,promise:fetch("/api/auth/session",{cache:"no-store",headers:{"x-tab-session":p.token}}).then(function(res){return res.json();})};}}}catch(se){}var ua=navigator.userAgent||"";var isIos=/iPad|iPhone|iPod/.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);var syncStandalone=function(){var isSa=navigator.standalone===true||(window.matchMedia&&window.matchMedia("(display-mode: standalone)").matches);if(isIos&&isSa){r.classList.add("aven-ios-standalone");}else{r.classList.remove("aven-ios-standalone");}};syncStandalone();window.addEventListener("pageshow",syncStandalone,{passive:true});if(window.matchMedia){var mq=window.matchMedia("(display-mode: standalone)");if(mq&&mq.addEventListener){mq.addEventListener("change",syncStandalone);}}if("serviceWorker"in navigator&&window.isSecureContext){window.addEventListener("load",function(){navigator.serviceWorker.register("/sw.js").then(function(reg){if(reg&&reg.update)reg.update().catch(function(){});}).catch(function(){});});}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="font-sans bg-[var(--background)] text-[var(--foreground)] min-h-[100dvh] antialiased selection:bg-[#080808] selection:text-white dark:selection:bg-white dark:selection:text-[#080808]">
        <TooltipProvider delayDuration={250}>{children}</TooltipProvider>
        <Toaster
          position="top-right"
          closeButton={false}
          visibleToasts={3}
          gap={8}
          offset={{
            top: "max(3.75rem, calc(env(safe-area-inset-top) + 3.5rem))",
            right: "16px",
            left: "12px",
          }}
          mobileOffset={{
            top: "max(3.75rem, calc(env(safe-area-inset-top) + 3.5rem))",
            left: "12px",
            right: "12px",
          }}
          toastOptions={{
            classNames: {
              toast:
                "!font-sans !rounded-[6px] !px-3 !py-2 !text-[12px] !leading-[16px] !font-medium !shadow-md !border !bg-[#FFFFFF] dark:!bg-[#121216] !border-[#DADADA] dark:!border-[#363636] !text-[#080808] dark:!text-[#FFFFFF]",
              title: "!text-[12px] !leading-[16px] !font-medium",
              description: "!text-[11px] !leading-[15px] !text-[#525252] dark:!text-[#B5B5B5]",
            },
          }}
        />
      </body>
    </html>
  );
}
