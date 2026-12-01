import type { Metadata } from "next";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "Aven360 ERP — Enterprise Management System | Aven Industrial Automation",
  description:
    "Aven360 ERP: One Platform. Complete Business Control. End-to-End Quotation, Proforma Invoice, Tax Invoice, Purchase Order, Finance, Expense & aMail System for Aven Industrial Automation",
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
    <html lang="en" className="dark">
      <body className="bg-[#09090b] text-zinc-100 min-h-screen antialiased selection:bg-zinc-800 selection:text-white">
        {children}
        <Toaster richColors position="bottom-right" />
      </body>
    </html>
  );
}
