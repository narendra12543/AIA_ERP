import type { Metadata } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import "./globals.css";

const inter = localFont({
  src: "./fonts/InterVariable.woff2",
  variable: "--font-inter",
  display: "swap",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "Aven360 ERP — Enterprise Management System",
  description:
    "End-to-End Quotation, Proforma Invoice, Tax Invoice, and Purchase Order System for Aven Industrial Automation",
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
    <html lang="en" className={`${inter.variable} dark`}>
      <body className="font-sans bg-[#09090b] text-zinc-100 min-h-[100dvh] antialiased selection:bg-zinc-800 selection:text-white">
        {children}
        <Toaster richColors position="bottom-right" />
      </body>
    </html>
  );
}
