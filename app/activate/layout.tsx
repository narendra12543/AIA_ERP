import type { Metadata } from "next";
import React from "react";

export const metadata: Metadata = {
  title: "Activate Account — AVEN360 ERP",
  referrer: "no-referrer",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function ActivateLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
