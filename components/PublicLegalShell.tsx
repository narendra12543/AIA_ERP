import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AvenMonogram, PlatinumWavesBackdrop } from "./PlatinumShieldHero";

interface PublicLegalShellProps {
  activePage: "privacy" | "terms";
  title: string;
  subtitle: string;
  lastUpdated: string;
  children: React.ReactNode;
}

export default function PublicLegalShell({
  activePage,
  title,
  subtitle,
  lastUpdated,
  children,
}: PublicLegalShellProps) {
  return (
    <div className="min-h-[100dvh] w-full flex flex-col justify-between bg-[#050505] text-[#FFFFFF] font-sans relative overflow-x-hidden">
      <PlatinumWavesBackdrop />

      {/* Compact Public Monochrome Top Bar */}
      <header className="relative z-10 w-full border-b border-[#FFFFFF]/10 bg-[#080808]/75 backdrop-blur-md">
        <div className="max-w-[980px] mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
          <Link
            href="/"
            className="flex items-center gap-2.5 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFFFFF]/40 rounded-md"
          >
            <AvenMonogram className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
            <span className="flex items-baseline tracking-tight leading-none">
              <span className="text-[16px] sm:text-[18px] font-bold text-[#FFFFFF]">AVEN360</span>
              <span className="text-[16px] sm:text-[18px] font-light text-[#E5E5E5] ml-1">ERP</span>
            </span>
          </Link>

          <nav aria-label="Legal navigation" className="flex items-center gap-1.5 sm:gap-2">
            <Link
              href="/privacy-policy"
              className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[12px] sm:text-[13px] font-medium transition-colors whitespace-nowrap ${
                activePage === "privacy"
                  ? "bg-[#FFFFFF] text-[#080808]"
                  : "text-[#D4D4D4] hover:text-[#FFFFFF] hover:bg-[#1E1E1E]"
              }`}
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms-of-service"
              className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[12px] sm:text-[13px] font-medium transition-colors whitespace-nowrap ${
                activePage === "terms"
                  ? "bg-[#FFFFFF] text-[#080808]"
                  : "text-[#D4D4D4] hover:text-[#FFFFFF] hover:bg-[#1E1E1E]"
              }`}
            >
              Terms of Service
            </Link>
            <Link
              href="/"
              className="hidden sm:inline-flex items-center gap-1.5 ml-1 px-3 py-1.5 rounded-md border border-[#A8A8A8]/35 bg-[#141414]/90 text-[#E5E5E5] hover:text-[#FFFFFF] hover:border-[#FFFFFF]/55 text-[12px] sm:text-[13px] font-medium transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Sign In
            </Link>
          </nav>
        </div>
      </header>

      {/* Main Public Legal Document Surface */}
      <main className="relative z-10 flex-1 w-full max-w-[980px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
        <div className="mb-4 sm:hidden">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-[12px] text-[#D4D4D4] hover:text-[#FFFFFF] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to AVEN360 Home
          </Link>
        </div>

        <article className="rounded-2xl border border-[#A8A8A8]/30 bg-[linear-gradient(155deg,rgba(22,22,22,0.92)_0%,rgba(12,12,12,0.95)_60%,rgba(8,8,8,0.97)_100%)] backdrop-blur-md shadow-[0_24px_60px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.16)] p-5 sm:p-8 lg:p-10">
          <div className="border-b border-[#FFFFFF]/12 pb-5 sm:pb-6 mb-6 sm:mb-8">
            <p className="text-[11px] uppercase tracking-[0.18em] text-[#A8A8A8] font-medium">
              AVEN360 Enterprise Management System
            </p>
            <h1 className="mt-2 text-[24px] sm:text-[32px] font-semibold tracking-tight text-[#FFFFFF]">
              {title}
            </h1>
            <p className="mt-2 text-[13px] sm:text-[14px] text-[#D4D4D4] leading-relaxed">
              {subtitle}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#A8A8A8]">
              <span>Last Updated: {lastUpdated}</span>
              <span aria-hidden="true">•</span>
              <span>Operator: Aven Industrial Automation (Spareconn Solutions Pvt. Ltd.)</span>
            </div>
          </div>

          <div className="space-y-7 text-[13.5px] sm:text-[14.5px] leading-relaxed text-[#E5E5E5]">
            {children}
          </div>
        </article>
      </main>

      {/* Public Footer */}
      <footer className="relative z-10 w-full max-w-[980px] mx-auto px-4 sm:px-6 lg:px-8 py-5 border-t border-[#FFFFFF]/10 flex flex-col sm:flex-row items-center justify-between gap-2 text-[12px] text-[#A8A8A8]">
        <span>AVEN360 – Aven Industrial Automation</span>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <Link href="/" className="hover:text-[#FFFFFF] transition-colors">
            Home &amp; Sign In
          </Link>
          <Link href="/privacy-policy" className="hover:text-[#FFFFFF] transition-colors">
            Privacy Policy
          </Link>
          <Link href="/terms-of-service" className="hover:text-[#FFFFFF] transition-colors">
            Terms of Service
          </Link>
          <a
            href="mailto:sales@avenautomation.in"
            className="hover:text-[#FFFFFF] transition-colors"
          >
            sales@avenautomation.in
          </a>
        </div>
      </footer>
    </div>
  );
}
