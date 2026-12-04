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
    <html lang="en" className={`${geistSans.variable} dark`}>
      <body className="font-sans bg-[#F7F7F8] dark:bg-[#101012] text-[#18181B] dark:text-[#E4E4E7] min-h-[100dvh] antialiased selection:bg-[#27272A] selection:text-white">
        {children}
        <Toaster richColors position="bottom-right" />
      </body>
    </html>
  );
}
