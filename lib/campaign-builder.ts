export type CampaignBlockType =
  | "logo"
  | "heading"
  | "paragraph"
  | "richtext"
  | "product_image"
  | "image_text"
  | "two_column"
  | "button"
  | "divider"
  | "spacer"
  | "catalogue_link"
  | "contact_info"
  | "signature"
  | "footer"
  | "unsubscribe";

export interface CampaignCompanyContext {
  id?: string;
  companyName: string;
  shortCode?: string;
  tagline?: string;
  logoUrl?: string;
  address?: string;
  cityStateCountry?: string;
  phone?: string;
  email?: string;
  website?: string;
  gstin?: string;
}

export interface CampaignBlock {
  id: string;
  type: CampaignBlockType;
  locked?: boolean;
  data: {
    text?: string;
    subtext?: string;
    html?: string;
    align?: "left" | "center" | "right";
    level?: "h1" | "h2" | "h3";
    imageUrl?: string;
    imageAlt?: string;
    caption?: string;
    buttonLabel?: string;
    buttonUrl?: string;
    leftTitle?: string;
    leftText?: string;
    rightTitle?: string;
    rightText?: string;
    heightPx?: number;
    accentColor?: string;
    bgColor?: string;
    textColor?: string;
    paddingY?: number;
    senderName?: string;
    senderRole?: string;
    phone?: string;
    email?: string;
    website?: string;
    address?: string;
    linkTitle?: string;
    linkUrl?: string;
  };
}

export interface CampaignTemplateDefinition {
  id: string;
  name: string;
  category: string;
  description: string;
  subject: string;
  previewText: string;
  buildBlocks: (company: CampaignCompanyContext) => CampaignBlock[];
}

export const BLOCK_CATALOG: Array<{
  type: CampaignBlockType;
  label: string;
  description: string;
  category: "Branding" | "Content" | "Media" | "Actions" | "Compliance";
}> = [
  { type: "logo", label: "Company Logo", description: "Header with issuing company logo & name", category: "Branding" },
  { type: "heading", label: "Heading", description: "Bold section or hero headline", category: "Content" },
  { type: "paragraph", label: "Paragraph", description: "Clean body text with {{name}} / {{company}}", category: "Content" },
  { type: "richtext", label: "Rich Text / Specs", description: "Highlighted key specs or bullet summary", category: "Content" },
  { type: "product_image", label: "Product Image", description: "Machine photo / diagram with caption", category: "Media" },
  { type: "image_text", label: "Image + Text", description: "Product photo paired with benefit copy", category: "Media" },
  { type: "two_column", label: "Two-Column Specs", description: "Side-by-side highlights or metrics", category: "Content" },
  { type: "button", label: "CTA Button", description: "Primary call-to-action button link", category: "Actions" },
  { type: "catalogue_link", label: "Brochure / Link", description: "Downloadable PDF catalogue card", category: "Actions" },
  { type: "divider", label: "Divider Line", description: "Subtle monochrome horizontal rule", category: "Content" },
  { type: "spacer", label: "Spacer", description: "Controlled vertical breathing room", category: "Content" },
  { type: "contact_info", label: "Company Contact", description: "Phone, email, website & factory address", category: "Branding" },
  { type: "signature", label: "Sales Signature", description: "Sign-off name, title & company", category: "Branding" },
  { type: "footer", label: "Mandatory Footer", description: "Legal company identity & address", category: "Compliance" },
  { type: "unsubscribe", label: "Unsubscribe Block", description: "One-click opt-out compliance link", category: "Compliance" },
];

export function uid(prefix = "blk"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function esc(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeUrl(raw?: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s === "{{unsubscribe_url}}") return s;
  if (/^https?:\/\//i.test(s) || /^mailto:/i.test(s) || /^tel:/i.test(s) || s.startsWith("/")) {
    return esc(s);
  }
  return "";
}

function formatVars(text: string): string {
  return esc(text).replace(/\n/g, "<br/>");
}

export function normalizeCompanyContext(raw?: Partial<CampaignCompanyContext> | null): CampaignCompanyContext {
  return {
    id: raw?.id || "primary",
    companyName: (raw?.companyName || "").trim() || "Issuing Company",
    shortCode: (raw?.shortCode || "").trim(),
    tagline: (raw?.tagline || "").trim() || "Industrial Automation & Engineering Solutions",
    logoUrl: (raw?.logoUrl || "").trim() || "",
    address: (raw?.address || "").trim(),
    cityStateCountry: (raw?.cityStateCountry || "").trim(),
    phone: (raw?.phone || "").trim(),
    email: (raw?.email || "").trim(),
    website: (raw?.website || "").trim(),
    gstin: (raw?.gstin || "").trim(),
  };
}

export function createBlockByType(type: CampaignBlockType, company: CampaignCompanyContext): CampaignBlock {
  const c = normalizeCompanyContext(company);
  switch (type) {
    case "logo":
      return {
        id: uid(),
        type,
        data: {
          text: c.companyName,
          subtext: c.tagline || "",
          imageUrl: c.logoUrl || "",
          align: "left",
        },
      };
    case "heading":
      return {
        id: uid(),
        type,
        data: {
          text: "Precision Engineering Built for Reliable Production",
          level: "h1",
          align: "left",
        },
      };
    case "paragraph":
      return {
        id: uid(),
        type,
        data: {
          text: "Dear {{name}},\n\nWe are reaching out to {{company}} regarding our latest industrial automation systems engineered for high uptime, cleaner shop-floor ergonomics, and predictable ROI.",
          align: "left",
        },
      };
    case "richtext":
      return {
        id: uid(),
        type,
        data: {
          subtext: "Key Engineering Advantages",
          text: "• Heavy-duty fabricated structure with precision Linear Guides\n• Turnkey PLC / HMI safety interlock integration\n• Factory pre-dispatch inspection & onsite commissioning support",
        },
      };
    case "product_image":
      return {
        id: uid(),
        type,
        data: {
          imageUrl: c.logoUrl || "",
          imageAlt: `${c.companyName} Equipment`,
          caption: "High-precision industrial workstation — CAD & live floor demonstration available",
          align: "center",
        },
      };
    case "image_text":
      return {
        id: uid(),
        type,
        data: {
          imageUrl: c.logoUrl || "",
          imageAlt: "Solution overview",
          leftTitle: "Application-Engineered Integration",
          text: "Tailored tooling, sensor feedback, and automated cycle verification configured to your component family.",
        },
      };
    case "two_column":
      return {
        id: uid(),
        type,
        data: {
          leftTitle: "Cycle & Quality",
          leftText: "Consistent repeatability across multi-shift factory lines with reduced operator fatigue.",
          rightTitle: "Service & Spares",
          rightText: "Direct engineering support, documented schematics, and fast dispatch spares coverage.",
        },
      };
    case "button":
      return {
        id: uid(),
        type,
        data: {
          buttonLabel: "Request Technical Quotation",
          buttonUrl: c.website || (c.email ? `mailto:${c.email}` : "https://avenautomation.in"),
          align: "left",
        },
      };
    case "catalogue_link":
      return {
        id: uid(),
        type,
        data: {
          linkTitle: `${c.companyName} — Technical Capabilities & Brochure`,
          subtext: "Download complete machine specifications, footprint dimensions, and integration case notes.",
          buttonLabel: "View Specification Sheet",
          linkUrl: c.website || "https://avenautomation.in",
        },
      };
    case "divider":
      return { id: uid(), type, data: { paddingY: 10 } };
    case "spacer":
      return { id: uid(), type, data: { heightPx: 18 } };
    case "contact_info":
      return {
        id: uid(),
        type,
        data: {
          text: c.companyName,
          phone: c.phone || "",
          email: c.email || "",
          website: c.website || "",
          address: [c.address, c.cityStateCountry].filter(Boolean).join(", "),
        },
      };
    case "signature":
      return {
        id: uid(),
        type,
        data: {
          senderName: `${c.companyName} Engineering Team`,
          senderRole: "Technical Sales & Applications",
          phone: c.phone || "",
          email: c.email || "",
        },
      };
    case "footer":
      return {
        id: uid(),
        type,
        locked: true,
        data: {
          text: `${c.companyName}${c.gstin ? ` · GSTIN: ${c.gstin}` : ""}`,
          address: [c.address, c.cityStateCountry].filter(Boolean).join(", "),
          subtext: "Sent as an authorized B2B business communication.",
        },
      };
    case "unsubscribe":
      return {
        id: uid(),
        type,
        locked: true,
        data: {
          text: "Prefer not to receive future product updates?",
          buttonLabel: "Unsubscribe instantly",
        },
      };
  }
}

export function ensureMandatoryComplianceBlocks(
  blocks: CampaignBlock[],
  company: CampaignCompanyContext
): CampaignBlock[] {
  const withoutFooter = blocks.filter((b) => b.type !== "footer" && b.type !== "unsubscribe");
  const existingFooter = blocks.find((b) => b.type === "footer") || createBlockByType("footer", company);
  const existingUnsub = blocks.find((b) => b.type === "unsubscribe") || createBlockByType("unsubscribe", company);
  return [
    ...withoutFooter,
    { ...existingFooter, locked: true },
    { ...existingUnsub, locked: true },
  ];
}

export function validateCampaignBlocks(blocks: CampaignBlock[], subject: string): string[] {
  const warnings: string[] = [];
  if (!subject.trim()) {
    warnings.push("Campaign subject line is empty.");
  }
  const hasFooter = blocks.some((b) => b.type === "footer");
  const hasUnsub = blocks.some((b) => b.type === "unsubscribe");
  if (!hasFooter || !hasUnsub) {
    warnings.push("Mandatory Footer & Unsubscribe compliance blocks must remain present.");
  }
  for (const b of blocks) {
    if (b.type === "button" && !safeUrl(b.data.buttonUrl)) {
      warnings.push(`CTA Button "${b.data.buttonLabel || "Untitled"}" needs a valid http(s):// or mailto: URL.`);
    }
    if (b.type === "catalogue_link" && !safeUrl(b.data.linkUrl)) {
      warnings.push(`Brochure Link "${b.data.linkTitle || "Untitled"}" needs a valid http(s):// URL.`);
    }
  }
  return warnings;
}

export function compileBlocksToEmailHtml(
  blocks: CampaignBlock[],
  opts: {
    company: CampaignCompanyContext;
    previewText?: string;
  }
): { html: string; text: string } {
  const c = normalizeCompanyContext(opts.company);
  const ordered = ensureMandatoryComplianceBlocks(blocks, c);
  const plainChunks: string[] = [];

  const renderedRows = ordered
    .map((block) => {
      const d = block.data || {};
      switch (block.type) {
        case "logo": {
          plainChunks.push(`${d.text || c.companyName}${d.subtext ? ` — ${d.subtext}` : ""}`);
          const logoImg =
            d.imageUrl && safeUrl(d.imageUrl)
              ? `<img src="${safeUrl(d.imageUrl)}" alt="${esc(d.text || c.companyName)}" style="max-height:42px;max-width:160px;object-fit:contain;display:block;border:0;margin-bottom:8px;" />`
              : "";
          return `
            <tr>
              <td align="${d.align || "left"}" style="padding:24px 28px 16px 28px;border-bottom:1px solid #e4e4e7;background:#fafafa;">
                ${logoImg}
                <div style="font-size:15px;font-weight:700;letter-spacing:-0.01em;color:#111111;">${esc(d.text || c.companyName)}</div>
                ${d.subtext ? `<div style="font-size:12px;color:#52525b;margin-top:3px;">${esc(d.subtext)}</div>` : ""}
              </td>
            </tr>`;
        }
        case "heading": {
          const size = d.level === "h2" ? "18px" : d.level === "h3" ? "15px" : "22px";
          plainChunks.push(d.text || "");
          return `
            <tr>
              <td align="${d.align || "left"}" style="padding:20px 28px 8px 28px;font-size:${size};line-height:1.3;font-weight:700;letter-spacing:-0.02em;color:#111111;">
                ${formatVars(d.text || "")}
              </td>
            </tr>`;
        }
        case "paragraph": {
          plainChunks.push(d.text || "");
          return `
            <tr>
              <td align="${d.align || "left"}" style="padding:8px 28px 12px 28px;font-size:14px;line-height:1.6;color:#27272a;">
                ${formatVars(d.text || "")}
              </td>
            </tr>`;
        }
        case "richtext": {
          plainChunks.push(`${d.subtext ? d.subtext + ": " : ""}${d.text || ""}`);
          return `
            <tr>
              <td style="padding:8px 28px 14px 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;border:1px solid #e4e4e7;border-radius:6px;">
                  <tr>
                    <td style="padding:14px 16px;font-size:13px;line-height:1.6;color:#18181b;">
                      ${d.subtext ? `<div style="font-weight:700;margin-bottom:6px;color:#111111;">${esc(d.subtext)}</div>` : ""}
                      ${formatVars(d.text || "")}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`;
        }
        case "product_image": {
          plainChunks.push(d.caption || d.imageAlt || "Product image");
          const img = safeUrl(d.imageUrl);
          return `
            <tr>
              <td align="${d.align || "center"}" style="padding:12px 28px;">
                ${
                  img
                    ? `<img src="${img}" alt="${esc(d.imageAlt || "Product")}" style="max-width:100%;height:auto;border-radius:6px;border:1px solid #e4e4e7;display:block;margin:0 auto;" />`
                    : `<div style="padding:24px;border:1px dashed #d4d4d8;border-radius:6px;color:#71717a;font-size:12px;">Product Image Placeholder (${esc(d.imageAlt || "Set image URL")})</div>`
                }
                ${d.caption ? `<div style="font-size:12px;color:#52525b;margin-top:8px;">${esc(d.caption)}</div>` : ""}
              </td>
            </tr>`;
        }
        case "image_text": {
          plainChunks.push(`${d.leftTitle || ""}: ${d.text || ""}`);
          const img = safeUrl(d.imageUrl);
          return `
            <tr>
              <td style="padding:12px 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e4e4e7;border-radius:6px;">
                  <tr>
                    <td width="38%" valign="top" style="padding:12px;">
                      ${
                        img
                          ? `<img src="${img}" alt="${esc(d.imageAlt || "")}" style="width:100%;height:auto;border-radius:4px;display:block;" />`
                          : `<div style="padding:20px 8px;background:#f4f4f5;text-align:center;font-size:11px;color:#71717a;border-radius:4px;">Media</div>`
                      }
                    </td>
                    <td width="62%" valign="top" style="padding:12px 14px 12px 4px;font-size:13px;line-height:1.55;color:#27272a;">
                      ${d.leftTitle ? `<div style="font-weight:700;color:#111111;margin-bottom:4px;">${esc(d.leftTitle)}</div>` : ""}
                      ${formatVars(d.text || "")}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`;
        }
        case "two_column": {
          plainChunks.push(`${d.leftTitle}: ${d.leftText} | ${d.rightTitle}: ${d.rightText}`);
          return `
            <tr>
              <td style="padding:10px 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td width="48%" valign="top" style="padding:12px;background:#fafafa;border:1px solid #e4e4e7;border-radius:6px;">
                      <div style="font-size:13px;font-weight:700;color:#111111;margin-bottom:4px;">${esc(d.leftTitle || "")}</div>
                      <div style="font-size:12px;line-height:1.55;color:#3f3f46;">${formatVars(d.leftText || "")}</div>
                    </td>
                    <td width="4%">&nbsp;</td>
                    <td width="48%" valign="top" style="padding:12px;background:#fafafa;border:1px solid #e4e4e7;border-radius:6px;">
                      <div style="font-size:13px;font-weight:700;color:#111111;margin-bottom:4px;">${esc(d.rightTitle || "")}</div>
                      <div style="font-size:12px;line-height:1.55;color:#3f3f46;">${formatVars(d.rightText || "")}</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`;
        }
        case "button": {
          const href = safeUrl(d.buttonUrl) || "#";
          plainChunks.push(`${d.buttonLabel || "Learn more"}: ${href}`);
          return `
            <tr>
              <td align="${d.align || "left"}" style="padding:12px 28px 16px 28px;">
                <a href="${href}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#111111;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;padding:11px 20px;border-radius:6px;border:1px solid #111111;">
                  ${esc(d.buttonLabel || "Learn More")}
                </a>
              </td>
            </tr>`;
        }
        case "catalogue_link": {
          const href = safeUrl(d.linkUrl) || "#";
          plainChunks.push(`${d.linkTitle || "Brochure"}: ${href}`);
          return `
            <tr>
              <td style="padding:10px 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #d4d4d8;border-radius:6px;">
                  <tr>
                    <td style="padding:14px 16px;">
                      <div style="font-size:13px;font-weight:700;color:#111111;">${esc(d.linkTitle || "Product Catalogue")}</div>
                      ${d.subtext ? `<div style="font-size:12px;color:#52525b;margin:4px 0 10px 0;">${esc(d.subtext)}</div>` : ""}
                      <a href="${href}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#ffffff;color:#111111;border:1px solid #111111;font-size:12px;font-weight:600;text-decoration:none;padding:7px 14px;border-radius:5px;">
                        ${esc(d.buttonLabel || "Open Document")}
                      </a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`;
        }
        case "divider":
          return `
            <tr>
              <td style="padding:${Number(d.paddingY ?? 10)}px 28px;">
                <div style="height:1px;background:#e4e4e7;width:100%;"></div>
              </td>
            </tr>`;
        case "spacer":
          return `
            <tr>
              <td style="height:${Number(d.heightPx ?? 18)}px;font-size:1px;line-height:1px;">&nbsp;</td>
            </tr>`;
        case "contact_info": {
          plainChunks.push(`${d.text || c.companyName} | ${d.phone || ""} | ${d.email || ""} | ${d.address || ""}`);
          return `
            <tr>
              <td style="padding:12px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;line-height:1.6;color:#3f3f46;">
                <strong style="color:#111111;">${esc(d.text || c.companyName)}</strong><br/>
                ${d.address ? `${esc(d.address)}<br/>` : ""}
                ${[d.phone ? `Tel: ${esc(d.phone)}` : "", d.email ? `Email: ${esc(d.email)}` : "", d.website ? `Web: ${esc(d.website)}` : ""].filter(Boolean).join(" &nbsp;|&nbsp; ")}
              </td>
            </tr>`;
        }
        case "signature": {
          plainChunks.push(`${d.senderName || c.companyName} — ${d.senderRole || ""}`);
          return `
            <tr>
              <td style="padding:14px 28px 18px 28px;font-size:13px;line-height:1.55;color:#27272a;">
                Best regards,<br/>
                <strong style="color:#111111;">${esc(d.senderName || c.companyName)}</strong><br/>
                ${d.senderRole ? `<span style="color:#52525b;font-size:12px;">${esc(d.senderRole)}</span><br/>` : ""}
                ${[d.phone ? esc(d.phone) : "", d.email ? esc(d.email) : ""].filter(Boolean).join(" · ")}
              </td>
            </tr>`;
        }
        case "footer": {
          plainChunks.push(d.text || c.companyName);
          return `
            <tr>
              <td style="padding:16px 28px 8px 28px;background:#f4f4f5;border-top:1px solid #e4e4e7;font-size:11px;line-height:1.5;color:#52525b;">
                <strong style="color:#18181b;">${esc(d.text || c.companyName)}</strong><br/>
                ${d.address ? `${esc(d.address)}<br/>` : ""}
                ${d.subtext ? esc(d.subtext) : ""}
              </td>
            </tr>`;
        }
        case "unsubscribe": {
          plainChunks.push(`${d.text || "Unsubscribe"}: {{unsubscribe_url}}`);
          return `
            <tr>
              <td style="padding:6px 28px 20px 28px;background:#f4f4f5;font-size:11px;color:#52525b;">
                ${esc(d.text || "Prefer not to receive future updates?")}
                <a href="{{unsubscribe_url}}" style="color:#111111;font-weight:600;text-decoration:underline;">
                  ${esc(d.buttonLabel || "Unsubscribe")}
                </a>
              </td>
            </tr>`;
        }
      }
    })
    .join("\n");

  const previewHtml = opts.previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(opts.previewText)}</div>`
    : "";

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  ${previewHtml}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden;">
          ${renderedRows}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    html,
    text: plainChunks.filter(Boolean).join("\n\n"),
  };
}

export const INDUSTRIAL_B2B_TEMPLATES: CampaignTemplateDefinition[] = [
  {
    id: "company_introduction",
    name: "1. Company Introduction & Capability Brief",
    category: "Awareness",
    description: "Introduce your issuing company, engineering scope, and contact team.",
    subject: "Engineering & Automation Capabilities for {{company}}",
    previewText: "Turnkey machinery, fabrication & industrial integration support",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: `Partnering with {{company}} on Reliable Automation`, level: "h1", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: `Dear {{name}},\n\nAt ${c.companyName}, we design and build production-ready industrial machinery, test benches, and turnkey assembly workstations built for continuous factory operation.`, align: "left" } },
          { id: uid(), type: "two_column", data: { leftTitle: "Design & Fabrication", leftText: "In-house mechanical design, structural welding, and precision machined sub-assemblies.", rightTitle: "Controls & Integration", rightText: "Industrial PLC, HMI, safety light curtains, and full factory acceptance testing." } },
          { id: uid(), type: "button", data: { buttonLabel: "Schedule a Capability Discussion", buttonUrl: c.website || (c.email ? `mailto:${c.email}` : "https://avenautomation.in"), align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "new_product_launch",
    name: "2. New Product Launch",
    category: "Product",
    description: "Announce a new machine platform or turnkey system with media & CTA.",
    subject: "Introducing New Industrial System Architecture for {{company}}",
    previewText: "Faster cycle times, cleaner safety compliance & compact footprint",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Next-Generation Turnkey Workstation Release", level: "h1", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: "Dear {{name}},\n\nOur engineering team has released an upgraded modular platform engineered for reduced changeover time and deterministic throughput.", align: "left" } },
          createBlockByType("product_image", c),
          createBlockByType("richtext", c),
          { id: uid(), type: "button", data: { buttonLabel: "Request Product Specification Sheet", buttonUrl: c.website || (c.email ? `mailto:${c.email}` : "https://avenautomation.in"), align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "product_catalogue_brochure",
    name: "3. Product Catalogue / Brochure Share",
    category: "Collateral",
    description: "Deliver downloadable capability brochures directly to procurement teams.",
    subject: `${"{{company}}"} — Updated Engineering Catalogue & Application Guide`,
    previewText: "Download latest technical portfolio & standard cell footprints",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Updated Technical Catalogue & Product Portfolio", level: "h1", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: "Dear {{name}},\n\nFor your upcoming capital equipment planning at {{company}}, we have compiled our updated technical brochure covering custom machinery, fixtures, and line automation.", align: "left" } },
          createBlockByType("catalogue_link", c),
          createBlockByType("contact_info", c),
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "quotation_rfq_followup",
    name: "4. Quotation / RFQ Follow-up",
    category: "Sales Pipeline",
    description: "Professional technical follow-up for active quotations and RFQs.",
    subject: "Following Up on Technical Proposal & Timeline — {{company}}",
    previewText: "Clarifications, optional scope configurations & lead time review",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Proposal Review & Technical Clarification", level: "h2", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: "Dear {{name}},\n\nI wanted to follow up regarding our proposal shared with {{company}}. Please let us know if your engineering or purchase team requires revised GA drawings, alternate instrumentation options, or updated dispatch schedules.", align: "left" } },
          { id: uid(), type: "button", data: { buttonLabel: "Confirm Technical Review Call", buttonUrl: c.email ? `mailto:${c.email}?subject=RFQ%20Review` : "https://avenautomation.in", align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "factory_visit_demo_invite",
    name: "5. Factory Visit / Live Demo Invitation",
    category: "Engagement",
    description: "Invite plant heads and engineering leads to witness running machines.",
    subject: "Invitation: Live Equipment Demonstration & Plant Walkthrough",
    previewText: "Inspect machining quality, control cabinets & FAT testing live",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Invitation for Live Factory Walkthrough", level: "h1", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: `Dear {{name}},\n\nWe warmly invite your team at {{company}} to visit ${c.companyName} for a live demonstration of running assemblies, electrical panel wiring standards, and Pre-Dispatch Quality checks.`, align: "left" } },
          createBlockByType("contact_info", c),
          { id: uid(), type: "button", data: { buttonLabel: "Book Preferred Visit Slot", buttonUrl: c.email ? `mailto:${c.email}?subject=Factory%20Visit%20Request` : "https://avenautomation.in", align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "amc_service_maintenance",
    name: "6. AMC / Service & Maintenance Reminder",
    category: "Aftermarket",
    description: "Preventive inspection, calibration, and spare parts readiness notice.",
    subject: "Preventive Maintenance & AMC Inspection Window for {{company}}",
    previewText: "Reduce unplanned downtime with scheduled preventive calibration",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Preventive Service & Spares Readiness", level: "h2", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: "Dear {{name}},\n\nTo help {{company}} avoid unplanned line stoppages, our service engineers offer scheduled preventive audits covering pneumatics, servo tuning, safety interlocks, and wear spares.", align: "left" } },
          createBlockByType("two_column", c),
          { id: uid(), type: "button", data: { buttonLabel: "Schedule Service Audit", buttonUrl: c.email ? `mailto:${c.email}?subject=AMC%20Service%20Inquiry` : "https://avenautomation.in", align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "seasonal_festival_greeting",
    name: "7. Seasonal / Festival Business Greeting",
    category: "Relationship",
    description: "Clean executive greeting keeping brand recall warm without clutter.",
    subject: `Warm Wishes to {{company}} from ${"Team"}`,
    previewText: "Thank you for your continued trust and partnership",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Season’s Greetings & Appreciation", level: "h1", align: "center" } },
          { id: uid(), type: "paragraph", data: { text: `Dear {{name}},\n\nWishing you and everyone at {{company}} continued prosperity, safety, and operational excellence. We value our partnership and look forward to supporting your upcoming engineering goals.`, align: "center" } },
          createBlockByType("divider", c),
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "inactive_client_reactivation",
    name: "8. Inactive Client Reactivation",
    category: "Retention",
    description: "Re-engage past industrial buyers with updated capabilities.",
    subject: "New Automation Capabilities & Reconnecting with {{company}}",
    previewText: "See what changed across our design & quick-turn fabrication cells",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Checking In with {{company}}", level: "h2", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: `Dear {{name}},\n\nIt has been some time since our last project together. Since then, ${c.companyName} has expanded manufacturing capacity and shortened standard machine delivery lead times.`, align: "left" } },
          createBlockByType("richtext", c),
          { id: uid(), type: "button", data: { buttonLabel: "Share Upcoming Requirement", buttonUrl: c.email ? `mailto:${c.email}` : "https://avenautomation.in", align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "trade_exhibition_invitation",
    name: "9. Trade Fair / Exhibition Invitation",
    category: "Events",
    description: "Invite contacts to visit your booth or technical showcase.",
    subject: `Meet ${"Our Engineering Team"} — Exhibition Hall Pass & Live Demo`,
    previewText: "Visit our stall for live equipment demos & engineering consults",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Meet Our Engineering Team at the Expo", level: "h1", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: "Dear {{name}},\n\nWill your team at {{company}} be attending this season's industrial automation exhibition? We would be delighted to host you at our booth for a dedicated 20-minute technical briefing.", align: "left" } },
          createBlockByType("image_text", c),
          { id: uid(), type: "button", data: { buttonLabel: "Reserve Meeting Time", buttonUrl: c.email ? `mailto:${c.email}?subject=Expo%20Meeting` : "https://avenautomation.in", align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
  {
    id: "case_study_success_story",
    name: "10. Customer Case Study / Success Story",
    category: "Proof",
    description: "Share measurable cycle-time & quality gains from real deployments.",
    subject: "Case Study: Cutting Cycle Time & Rework on Industrial Lines",
    previewText: "Real floor outcomes, fixture architecture & ROI metrics",
    buildBlocks: (co) => {
      const c = normalizeCompanyContext(co);
      return ensureMandatoryComplianceBlocks(
        [
          createBlockByType("logo", c),
          { id: uid(), type: "heading", data: { text: "Application Case Study: Measurable Line Efficiency", level: "h1", align: "left" } },
          { id: uid(), type: "paragraph", data: { text: "Dear {{name}},\n\nManufacturers operating high-mix lines face constant pressure to improve cycle consistency without adding floor space. Here is how a turnkey automated cell transformed output:", align: "left" } },
          { id: uid(), type: "two_column", data: { leftTitle: "Before Automation", leftText: "Manual fixture clamping, operator-dependent inspection, and variable shift output.", rightTitle: "After Commissioning", rightText: "Zero-error poka-yoke clamping, automatic cycle logging, and faster throughput." } },
          { id: uid(), type: "button", data: { buttonLabel: "Request Similar Concept Layout", buttonUrl: c.email ? `mailto:${c.email}` : "https://avenautomation.in", align: "left" } },
          createBlockByType("signature", c),
        ],
        c
      );
    },
  },
];
