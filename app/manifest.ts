import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "AVEN360 ERP — Enterprise Management System",
    short_name: "AVEN360",
    description:
      "Unified AVEN360 Enterprise ERP for Quotations, Invoices, Purchase Orders, Finance, aConnect, aMail, and Team Operations.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#080808",
    theme_color: "#080808",
    categories: ["business", "productivity", "finance"],
    icons: [
      {
        src: "/icons/aven-icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/aven-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/aven-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
