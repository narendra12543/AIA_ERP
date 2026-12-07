import type { Metadata } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import "./globals.css";

const geistSans = localFont({
  src: "./fonts/Geist-Variable.woff2",
  variable: "--font-geist-sans",
  display: "swap",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "Aven360 ERP — Enterprise Management System",
  description:
    "End-to-End Quotation, Proforma Invoice, Tax Invoice, and Purchase Order System for Aven Industrial Automation",
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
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
            __html: `(function(){try{var t=localStorage.getItem("aven_theme");var r=document.documentElement;if(t==="dark"){r.classList.remove("light");r.classList.add("dark");}else{r.classList.remove("dark");r.classList.add("light");}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="font-sans bg-[var(--background)] text-[var(--foreground)] min-h-[100dvh] antialiased selection:bg-[#080808] selection:text-white dark:selection:bg-white dark:selection:text-[#080808]">
        {children}
        <Toaster richColors position="bottom-right" />
      </body>
    </html>
  );
}
