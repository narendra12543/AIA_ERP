import { NextRequest, NextResponse } from "next/server";
import { Quotation } from "../../../lib/types";
import { query, initDb, isDbConfigured } from "../../../lib/db";
import { authenticateRequest } from "../../../lib/auth";
import { getQuotationActionScope, getRecordScopeForModule, hasPermission, normalizeRole } from "../../../lib/permissions";
import { getFYFromDate } from "../../../lib/financial-year";
import {
  ConcurrencyConflictError,
  allocateAtomicQuotationNo,
  withTransaction,
} from "../../../lib/db-integrity";
import {
  allocateCompanyDocumentNumber,
  assertAndRegisterTaxInvoice,
  companyProfilesTableExists,
  resolveDocumentIssuingSnapshot,
} from "../../../lib/company-profiles-server";
import { compareQuotationsDesc, parseQuotationHierarchy, resolveDynamicQuotationStatus } from "../../../lib/quote-ordering";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function dbUnavailableResponse(message = "DATABASE_UNAVAILABLE: DATABASE_URL is not configured.") {
  return NextResponse.json({ error: message, code: "DATABASE_UNAVAILABLE" }, { status: 503 });
}

function stripTrailingRevisionSuffix(quotationNo: string): string {
  return String(quotationNo || "")
    .trim()
    .replace(/(?:-R\d+)+$/i, "")
    .trim();
}

function escapeRegexLiteral(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesQuotationScopeRow(
  user: any,
  row: { created_by_user_id?: string | null; assigned_user_id?: string | null; department_id?: string | null },
  action: "view" | "edit" | "delete" | "revise"
): boolean {
  if (normalizeRole(user?.role) === "Admin" || String(user?.roleSlug || "").toLowerCase() === "admin") {
    return true;
  }
  const scope = getQuotationActionScope(user, action);
  if (scope === "company") return true;
  if (scope === "department") {
    return Boolean(user?.departmentId && row.department_id && row.department_id === user.departmentId);
  }
  if (scope === "assigned") {
    return row.assigned_user_id === user?.userId || row.created_by_user_id === user?.userId;
  }
  // scope === "own"
  return row.created_by_user_id === user?.userId;
}

async function allocateAtomicRevisionNumber(client: any, baseNo: string): Promise<string> {
  const cleanBase = stripTrailingRevisionSuffix(baseNo);
  if (!cleanBase) {
    throw new Error("Base quotation number is required to create a revision.");
  }

  // Advisory transaction lock per quotation family guarantees collision-free R1, R2, R3 under concurrency
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('qrev:' || $1))`, [cleanBase]);

  const famRes = await client.query(
    `SELECT quotation_no FROM quotes WHERE quotation_no = $1 OR quotation_no LIKE $2`,
    [cleanBase, `${cleanBase}-R%`]
  );
  const re = new RegExp(`^${escapeRegexLiteral(cleanBase)}-R(\\d+)$`, "i");
  let maxRev = 0;
  for (const r of famRes.rows) {
    const m = String(r.quotation_no || "").trim().match(re);
    if (m) {
      const idx = parseInt(m[1], 10);
      if (Number.isFinite(idx) && idx > maxRev) maxRev = idx;
    }
  }
  return `${cleanBase}-R${maxRev + 1}`;
}

async function syncClientFromQuote(quote: Quotation): Promise<void> {
  const cName = (quote.client_name || "").trim();
  if (!cName) return;

  const clientData = {
    id: `cli_${cName.toLowerCase().replace(/[^a-z0-9]/g, "_")}`,
    name: cName,
    header: quote.client_header || `To, ${cName}${quote.client_address ? `, ${quote.client_address}` : ""}`,
    contact: quote.client_contact || "",
    email: quote.client_email || "",
    gstin: quote.client_gstin || "",
    address: quote.client_address || "",
    place_of_supply: quote.place_of_supply || quote.state || "27-Maharashtra",
    updated_at: new Date().toISOString(),
  };

  if (isDbConfigured()) {
    try {
      await initDb();
      await query(
        `INSERT INTO clients (id, name, header, contact, email, gstin, address, place_of_supply, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (name) DO UPDATE SET
           header = EXCLUDED.header,
           contact = COALESCE(NULLIF(EXCLUDED.contact, ''), clients.contact),
           email = COALESCE(NULLIF(EXCLUDED.email, ''), clients.email),
           gstin = COALESCE(NULLIF(EXCLUDED.gstin, ''), clients.gstin),
           address = COALESCE(NULLIF(EXCLUDED.address, ''), clients.address),
           place_of_supply = EXCLUDED.place_of_supply,
           data = EXCLUDED.data,
           updated_at = CURRENT_TIMESTAMP`,
        [
          clientData.id,
          clientData.name,
          clientData.header,
          clientData.contact,
          clientData.email,
          clientData.gstin,
          clientData.address,
          clientData.place_of_supply,
          JSON.stringify(clientData),
        ]
      );
    } catch (e) {
      console.warn("PostgreSQL client sync warning:", e);
    }
  }
}

// GET /api/quotes
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canViewAll = hasPermission(auth.user, "quotations.view_all");
  const canViewOwn = hasPermission(auth.user, "quotations.view_own");
  if (!canViewAll && !canViewOwn) {
    return NextResponse.json({ error: "Forbidden: Missing quotation view permission", code: "PERMISSION_DENIED" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");

  if (!isDbConfigured()) {
    return dbUnavailableResponse("DATABASE_UNAVAILABLE: DATABASE_URL environment variable is required.");
  }

  try {
    await initDb();
    const scope = getRecordScopeForModule(auth.user, "quotations", "company");
    let scopeClause = "";
    const scopeParams: any[] = [];
    if (scope === "own") {
      scopeParams.push(auth.user.userId);
      scopeClause = ` AND created_by_user_id = $${scopeParams.length}`;
    } else if (scope === "assigned") {
      scopeParams.push(auth.user.userId);
      scopeClause = ` AND (assigned_user_id = $${scopeParams.length} OR created_by_user_id = $${scopeParams.length})`;
    } else if (scope === "department") {
      if (!auth.user.departmentId) {
        return NextResponse.json(id ? { error: "Quotation not found" } : [], { status: id ? 404 : 200 });
      }
      scopeParams.push(auth.user.departmentId);
      scopeClause = ` AND department_id = $${scopeParams.length}`;
    }

    if (id) {
      const res = await query(
        `SELECT id, data, COALESCE(version, 1) AS version, created_by_user_id, assigned_user_id, department_id
         FROM quotes
         WHERE id = $1 OR quotation_no = $1
         ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END
         LIMIT 1`,
        [id]
      );
      if (!res) {
        return dbUnavailableResponse("DATABASE_UNAVAILABLE: Failed to retrieve quotation from persistent storage.");
      }
      if (res.rows.length === 0) {
        return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
      }
      const row = res.rows[0];
      if (!matchesQuotationScopeRow(auth.user, row, "view")) {
        return NextResponse.json(
          { error: "Forbidden: Quotation is outside your authorized scope.", code: "FORBIDDEN" },
          { status: 403 }
        );
      }
      return NextResponse.json({ ...row.data, version: Number(row.version || 1) });
    } else {
      const paginated = searchParams.get("paginated") === "1";
      const fullMode = searchParams.get("full") === "1";
      if (!paginated) {
        const whereSql = scopeClause ? `WHERE 1=1${scopeClause}` : "";
        const selectSql = fullMode
          ? `SELECT data, COALESCE(version, 1) AS version FROM quotes ${whereSql} ORDER BY updated_at DESC`
          : `SELECT (data - 'design_image_path' - 'company_snapshot') AS data, COALESCE(version, 1) AS version, (COALESCE(length(data->>'design_image_path'), 0) > 0) AS has_design_image FROM quotes ${whereSql} ORDER BY updated_at DESC`;
        const res = await query(selectSql, scopeParams);
        if (!res) {
          return dbUnavailableResponse("DATABASE_UNAVAILABLE: Failed to retrieve quotations from persistent storage.");
        }
        const quotes = res.rows.map((r) =>
          fullMode
            ? { ...r.data, version: Number(r.version || 1) }
            : {
                ...r.data,
                version: Number(r.version || 1),
                has_design_image: Boolean(r.has_design_image),
                _lightweight: true,
              }
        );
        return NextResponse.json(quotes);
      }

      // Server-side paginated & filtered register mode
      const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "25", 10) || 25));
      const offset = (page - 1) * limit;
      const fyFilter = (searchParams.get("fy") || "").trim();
      const monthFilter = (searchParams.get("month") || "").trim();
      const statusFilter = (searchParams.get("status") || "").trim();
      const searchFilter = (searchParams.get("search") || "").trim();

      const params = [...scopeParams];
      let filterSql = scopeClause || "";

      if (statusFilter && statusFilter !== "all") {
        params.push(statusFilter.toLowerCase());
        filterSql += ` AND LOWER(COALESCE(data->>'status', 'Draft')) = $${params.length}`;
      }
      if (searchFilter) {
        params.push(`%${searchFilter}%`);
        filterSql += ` AND (quotation_no ILIKE $${params.length} OR client_name ILIKE $${params.length} OR COALESCE(subject, '') ILIKE $${params.length} OR COALESCE(product_type, '') ILIKE $${params.length})`;
      }
      if (fyFilter && fyFilter !== "ALL") {
        const startYear = parseInt(fyFilter.slice(0, 4), 10);
        if (Number.isFinite(startYear)) {
          params.push(`${startYear}-04-01`, `${startYear + 1}-03-31`);
          filterSql += ` AND COALESCE(NULLIF(date, ''), TO_CHAR(updated_at, 'YYYY-MM-DD')) >= $${params.length - 1} AND COALESCE(NULLIF(date, ''), TO_CHAR(updated_at, 'YYYY-MM-DD')) <= $${params.length}`;
        }
      }
      if (monthFilter && monthFilter !== "all") {
        params.push(monthFilter);
        filterSql += ` AND SUBSTRING(COALESCE(NULLIF(date, ''), TO_CHAR(updated_at, 'YYYY-MM-DD')) FROM 1 FOR 7) = $${params.length}`;
      }

      const whereSql = filterSql ? `WHERE 1=1${filterSql}` : "";
      const [rowsRes, allQuoteNosRes, linkedOrdersRes] = await Promise.all([
        query(
          `SELECT id, quotation_no, date, pi_number, tax_invoice_number, client_po_no,
                  (data - 'design_image_path' - 'company_snapshot') AS data,
                  COALESCE(version, 1) AS version,
                  updated_at,
                  (COALESCE(length(data->>'design_image_path'), 0) > 0) AS has_design_image
           FROM quotes
           ${whereSql}
           ORDER BY COALESCE(NULLIF(date, ''), TO_CHAR(updated_at, 'YYYY-MM-DD')) DESC, updated_at DESC`,
          params
        ),
        query(`SELECT quotation_no FROM quotes`, []).catch(() => null),
        query(
          `SELECT DISTINCT quotation_no FROM finance_orders WHERE quotation_no IS NOT NULL AND quotation_no <> '' AND order_status <> 'Cancelled'`,
          []
        ).catch(() => null),
      ]);

      const maxRevByBase = new Map<string, number>();
      for (const qn of allQuoteNosRes?.rows || []) {
        const p = parseQuotationHierarchy(qn.quotation_no);
        const cur = maxRevByBase.get(p.baseKey) ?? -1;
        if (p.revNum > cur) maxRevByBase.set(p.baseKey, p.revNum);
      }
      const linkedOrderQNos = new Set<string>(
        (linkedOrdersRes?.rows || []).map((x) => String(x.quotation_no || "").trim()).filter(Boolean)
      );

      const allItemsSorted = (rowsRes?.rows || [])
        .map((r) => {
          const parsed = parseQuotationHierarchy(r.quotation_no || r.data?.quotation_no, r.date || r.data?.date);
          const hasNewerRevision = (maxRevByBase.get(parsed.baseKey) ?? parsed.revNum) > parsed.revNum;
          const dynStatus = resolveDynamicQuotationStatus({
            rawStatus: r.data?.status,
            quotationNo: r.quotation_no || r.data?.quotation_no,
            piNumber: r.pi_number || r.data?.pi_number,
            taxInvoiceNumber: r.tax_invoice_number || r.data?.tax_invoice_number,
            clientPoNo: r.client_po_no || r.data?.client_po_no,
            validUntil: r.data?.valid_until,
            sentAt: r.data?.sent_at,
            hasLinkedOrder: linkedOrderQNos.has(String(r.quotation_no || "")) || linkedOrderQNos.has(parsed.baseKey),
            hasNewerRevision,
          });
          return {
            ...r.data,
            status: dynStatus,
            version: Number(r.version || 1),
            updated_at: r.updated_at,
            has_design_image: Boolean(r.has_design_image),
            _lightweight: true,
          };
        })
        .sort(compareQuotationsDesc);

      const filteredItems = statusFilter && statusFilter !== "all"
        ? allItemsSorted.filter((it) => String(it.status || "").toLowerCase() === statusFilter.toLowerCase())
        : allItemsSorted;
      const total = filteredItems.length;
      const items = filteredItems.slice(offset, offset + limit);
      return NextResponse.json({
        items,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    }
  } catch (dbErr: any) {
    console.error("PostgreSQL read failed:", dbErr.message);
    return NextResponse.json(
      { error: "DATABASE_UNAVAILABLE: Persistent database connection error.", code: "DATABASE_UNAVAILABLE", details: dbErr.message },
      { status: 503 }
    );
  }
}

// POST /api/quotes (Create or Revise)
export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();

    if (Array.isArray(body)) {
      if (!hasPermission(auth.user, "quotations.create")) {
        return NextResponse.json(
          { error: "Forbidden: Missing required permission (quotations.create)", code: "PERMISSION_DENIED" },
          { status: 403 }
        );
      }
    } else {
      const rawQuoteNo = body?.quotation_no ? String(body.quotation_no).trim() : "";
      const isRevReq =
        body?.is_revision === true ||
        (body?.auto_number !== true && /(?:-R\d+)+$/i.test(rawQuoteNo));
      if (isRevReq) {
        if (!hasPermission(auth.user, "quotations.revise")) {
          return NextResponse.json(
            { error: "Forbidden: Missing required permission (quotations.revise)", code: "PERMISSION_DENIED" },
            { status: 403 }
          );
        }
      } else if (!hasPermission(auth.user, "quotations.create")) {
        return NextResponse.json(
          { error: "Forbidden: Missing required permission (quotations.create)", code: "PERMISSION_DENIED" },
          { status: 403 }
        );
      }
    }

    if (!isDbConfigured()) {
      return dbUnavailableResponse();
    }

    await initDb();

    if (Array.isArray(body)) {
      for (const q of body) {
        const id = q.id || q.quotation_no;
        await query(
          `INSERT INTO quotes (id, quotation_no, date, client_name, total, data, version)
           VALUES ($1, $2, $3, $4, $5, $6, 1)
           ON CONFLICT (id) DO UPDATE SET
             quotation_no = EXCLUDED.quotation_no,
             date = EXCLUDED.date,
             client_name = EXCLUDED.client_name,
             total = EXCLUDED.total,
             data = EXCLUDED.data,
             version = COALESCE(quotes.version, 1) + 1,
             updated_at = CURRENT_TIMESTAMP`,
          [id, q.quotation_no, q.date, q.client_name, Number(q.total) || 0, JSON.stringify(q)]
        );
      }
      return NextResponse.json({ success: true, count: body.length });
    }

    const hasCompanyProfiles = await companyProfilesTableExists();
    const isAdmin = normalizeRole(auth.user.role) === "Admin";

    const savedQuote = await withTransaction(async (client) => {
      const fyCode = body.date ? getFYFromDate(body.date) : undefined;
      let finalQuoteNo = body.quotation_no ? String(body.quotation_no).trim() : "";
      let finalPiNo = body.pi_number ? String(body.pi_number).trim() : "";
      let finalTiNo = body.tax_invoice_number ? String(body.tax_invoice_number).trim() : "";

      let issuingCompanyId = body.issuing_company_id ? String(body.issuing_company_id).trim() : "primary";
      let companySnapshot = body.company_snapshot || null;

      const hasExplicitRevisionIntent =
        body.is_revision === true ||
        (body.auto_number !== true && /(?:-R\d+)+$/i.test(finalQuoteNo));

      if (hasExplicitRevisionIntent) {
        const baseNo = stripTrailingRevisionSuffix(body.revision_base_no || body.original_quotation_no || finalQuoteNo);
        if (baseNo) {
          const scopeCheck = await client.query(
            `SELECT id, created_by_user_id, assigned_user_id, department_id FROM quotes WHERE quotation_no = $1 LIMIT 1`,
            [baseNo]
          );
          if (scopeCheck.rows.length > 0 && !matchesQuotationScopeRow(auth.user, scopeCheck.rows[0], "revise")) {
            throw new Error("Forbidden: Base quotation is outside your authorized scope.");
          }
        }
      }

      if (hasCompanyProfiles) {
        let baseCompanySnapshot = companySnapshot;
        let baseCompanyId = body.issuing_company_id || null;
        if (hasExplicitRevisionIntent) {
          const baseNo = stripTrailingRevisionSuffix(body.revision_base_no || body.original_quotation_no || finalQuoteNo);
          if (!baseCompanySnapshot && baseNo) {
            const origRes = await client.query(
              `SELECT issuing_company_id, company_snapshot FROM quotes WHERE quotation_no = $1 LIMIT 1`,
              [baseNo]
            );
            if (origRes.rows.length > 0) {
              baseCompanyId = baseCompanyId || origRes.rows[0].issuing_company_id || "primary";
              baseCompanySnapshot = origRes.rows[0].company_snapshot || null;
            }
          }
        }

        const resolved = await resolveDocumentIssuingSnapshot({
          requestedCompanyId: baseCompanyId,
          existingDoc: baseCompanySnapshot
            ? { issuing_company_id: baseCompanyId || "primary", company_snapshot: baseCompanySnapshot }
            : undefined,
          preserveExistingSnapshot: Boolean(hasExplicitRevisionIntent && baseCompanySnapshot),
          userRole: auth.user.role,
          isAdmin,
          runner: client,
        });
        issuingCompanyId = resolved.issuing_company_id;
        companySnapshot = resolved.company_snapshot;

        if (hasExplicitRevisionIntent) {
          const baseNo = stripTrailingRevisionSuffix(body.revision_base_no || body.original_quotation_no || finalQuoteNo);
          finalQuoteNo = await allocateAtomicRevisionNumber(client, baseNo);
        } else if (body.auto_number === true || !finalQuoteNo) {
          const allocQ = await allocateCompanyDocumentNumber(client, {
            companyId: issuingCompanyId,
            docType: "quotation",
            dateStr: body.date,
          });
          finalQuoteNo = allocQ.number;
        } else {
          const dup = await client.query(
            `SELECT id FROM quotes WHERE quotation_no = $1 LIMIT 1`,
            [finalQuoteNo]
          );
          if (dup.rows.length > 0) {
            if (body.manual_number === true || /(?:-R\d+)+$/i.test(finalQuoteNo)) {
              throw new ConcurrencyConflictError(
                `Quotation number ${finalQuoteNo} already exists.`,
                1,
                { quotation_no: finalQuoteNo }
              );
            }
            const allocQ = await allocateCompanyDocumentNumber(client, {
              companyId: issuingCompanyId,
              docType: "quotation",
              dateStr: body.date,
            });
            finalQuoteNo = allocQ.number;
          }
        }

        if (body.auto_pi_number === true) {
          const allocPi = await allocateCompanyDocumentNumber(client, {
            companyId: issuingCompanyId,
            docType: "pi",
            dateStr: body.pi_date || body.date,
          });
          finalPiNo = allocPi.number;
        }

        if (body.auto_ti_number === true) {
          const allocTi = await allocateCompanyDocumentNumber(client, {
            companyId: issuingCompanyId,
            docType: "tax_invoice",
            dateStr: body.tax_invoice_date || body.date,
          });
          finalTiNo = allocTi.number;
        }

        const newQuoteId = body.id || `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

        if (finalTiNo) {
          finalTiNo = await assertAndRegisterTaxInvoice(client, {
            quoteId: newQuoteId,
            gstin: companySnapshot?.gstin,
            dateStr: body.tax_invoice_date || body.date,
            invoiceNo: finalTiNo,
            companyId: issuingCompanyId,
          });
        }
        (body as any)._resolvedQuoteId = newQuoteId;
      } else {
        if (hasExplicitRevisionIntent) {
          const baseNo = stripTrailingRevisionSuffix(body.revision_base_no || body.original_quotation_no || finalQuoteNo);
          finalQuoteNo = await allocateAtomicRevisionNumber(client, baseNo);
        } else if (body.auto_number === true || !finalQuoteNo) {
          finalQuoteNo = await allocateAtomicQuotationNo(client, fyCode);
        } else {
          const dup = await client.query(
            `SELECT id FROM quotes WHERE quotation_no = $1 LIMIT 1`,
            [finalQuoteNo]
          );
          if (dup.rows.length > 0) {
            if (body.manual_number === true || /(?:-R\d+)+$/i.test(finalQuoteNo)) {
              throw new ConcurrencyConflictError(
                `Quotation number ${finalQuoteNo} already exists.`,
                1,
                { quotation_no: finalQuoteNo }
              );
            }
            finalQuoteNo = await allocateAtomicQuotationNo(client, fyCode);
          }
        }
      }

      const revMatch = finalQuoteNo.match(/^(.*?)-R(\d+)$/i);
      const newQuote: Quotation & { version?: number } = {
        ...body,
        id: (body as any)._resolvedQuoteId || body.id || `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        quotation_no: finalQuoteNo,
        ...(revMatch
          ? {
              original_quotation_no: revMatch[1],
              revision_index: parseInt(revMatch[2], 10),
            }
          : {}),
        pi_number: finalPiNo || body.pi_number || "",
        tax_invoice_number: finalTiNo || body.tax_invoice_number || "",
        issuing_company_id: issuingCompanyId,
        company_snapshot: companySnapshot,
        version: 1,
      };
      delete (newQuote as any)._resolvedQuoteId;
      delete (newQuote as any).auto_number;
      delete (newQuote as any).auto_pi_number;
      delete (newQuote as any).auto_ti_number;
      delete (newQuote as any).manual_number;
      delete (newQuote as any).confirm_company_switch;
      delete (newQuote as any)._lightweight;
      delete (newQuote as any).has_design_image;
      delete (newQuote as any).is_revision;
      delete (newQuote as any).revision_base_no;
      delete (newQuote as any)._isRevisionDraft;

      if (hasExplicitRevisionIntent) {
        const baseNo = stripTrailingRevisionSuffix(body.revision_base_no || body.original_quotation_no || finalQuoteNo);
        if (baseNo) {
          const scopeCheck = await client.query(
            `SELECT id, created_by_user_id, assigned_user_id, department_id FROM quotes WHERE quotation_no = $1 LIMIT 1`,
            [baseNo]
          );
          if (scopeCheck.rows.length > 0 && !matchesQuotationScopeRow(auth.user, scopeCheck.rows[0], "revise")) {
            throw new Error("Forbidden: Base quotation is outside your authorized scope.");
          }
        }
      }

      if (hasCompanyProfiles) {
        await client.query(
          `INSERT INTO quotes (id, quotation_no, date, client_name, pi_number, tax_invoice_number, total, data, version, created_by_user_id, assigned_user_id, department_id, issuing_company_id, company_snapshot)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10, $11, $12, $13)`,
          [
            newQuote.id,
            newQuote.quotation_no,
            newQuote.date,
            newQuote.client_name,
            newQuote.pi_number || "",
            newQuote.tax_invoice_number || "",
            Number(newQuote.total) || 0,
            JSON.stringify(newQuote),
            auth.user.userId,
            body.assigned_user_id ? String(body.assigned_user_id) : auth.user.userId,
            auth.user.departmentId || null,
            issuingCompanyId,
            companySnapshot ? JSON.stringify(companySnapshot) : null,
          ]
        );
      } else {
        await client.query(
          `INSERT INTO quotes (id, quotation_no, date, client_name, total, data, version, created_by_user_id, assigned_user_id, department_id)
           VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9)`,
          [
            newQuote.id,
            newQuote.quotation_no,
            newQuote.date,
            newQuote.client_name,
            Number(newQuote.total) || 0,
            JSON.stringify(newQuote),
            auth.user.userId,
            body.assigned_user_id ? String(body.assigned_user_id) : auth.user.userId,
            auth.user.departmentId || null,
          ]
        );
      }
      return newQuote;
    });

    await syncClientFromQuote(savedQuote);
    return NextResponse.json({ success: true, quote: savedQuote });
  } catch (err: any) {
    if (err instanceof ConcurrencyConflictError) {
      return NextResponse.json(
        { error: err.message, code: "CONCURRENCY_CONFLICT", serverVersion: err.serverVersion, serverRecord: err.serverRecord },
        { status: 409 }
      );
    }
    const msg = String(err?.message || "Failed to create quotation.");
    if (msg.startsWith("Forbidden:")) {
      return NextResponse.json({ success: false, error: msg, code: "FORBIDDEN" }, { status: 403 });
    }
    if (msg.startsWith("CONFLICT:")) {
      return NextResponse.json({ success: false, error: msg.slice(9), code: "TAX_INVOICE_CONFLICT" }, { status: 409 });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 400 });
  }
}

// PUT /api/quotes (Update with Optimistic Concurrency)
export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "quotations.edit" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const id = body.id || body.quotation_no;
    const expectedVersion =
      body.expected_version !== undefined
        ? Number(body.expected_version)
        : body.version !== undefined
        ? Number(body.version)
        : undefined;

    if (!isDbConfigured()) {
      return dbUnavailableResponse("DATABASE_UNAVAILABLE: DATABASE_URL is not configured for persistent storage.");
    }

    await initDb();
    const hasCompanyProfiles = await companyProfilesTableExists();
    const isAdmin = normalizeRole(auth.user.role) === "Admin";

    const updatedQuote = await withTransaction(async (client) => {
      const existingRes = await client.query(
        hasCompanyProfiles
          ? `SELECT id, COALESCE(version, 1) AS version, data, issuing_company_id, company_snapshot, tax_invoice_number, created_by_user_id, assigned_user_id, department_id
             FROM quotes
             WHERE id = $1 OR quotation_no = $1
             ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END
             LIMIT 1
             FOR UPDATE`
          : `SELECT id, COALESCE(version, 1) AS version, data, created_by_user_id, assigned_user_id, department_id
             FROM quotes
             WHERE id = $1 OR quotation_no = $1
             ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END
             LIMIT 1
             FOR UPDATE`,
        [id]
      );

      if (existingRes.rows.length > 0) {
        const row = existingRes.rows[0];
        if (!matchesQuotationScopeRow(auth.user, row, "edit")) {
          throw new Error("Forbidden: You do not have permission to edit quotations outside your authorized scope.");
        }
        const currentVer = Number(row.version || 1);
        if (expectedVersion !== undefined && Number.isFinite(expectedVersion) && currentVer !== expectedVersion) {
          throw new ConcurrencyConflictError(
            "This quotation has been updated elsewhere. Your unsaved changes are safe.",
            currentVer,
            { ...(row.data || {}), version: currentVer }
          );
        }

        let issuingCompanyId = body.issuing_company_id ?? row.issuing_company_id ?? row.data?.issuing_company_id ?? "primary";
        let companySnapshot = row.company_snapshot ?? row.data?.company_snapshot ?? null;
        let finalPiNo = body.pi_number !== undefined ? String(body.pi_number || "").trim() : String(row.data?.pi_number || "");
        let finalTiNo =
          body.tax_invoice_number !== undefined
            ? String(body.tax_invoice_number || "").trim()
            : String(row.data?.tax_invoice_number || row.tax_invoice_number || "");

        if (hasCompanyProfiles) {
          const prevCompanyId = row.issuing_company_id || row.data?.issuing_company_id || "primary";
          const switchingCompany = Boolean(
            body.issuing_company_id && body.issuing_company_id !== prevCompanyId
          );
          const isFinalized =
            Boolean(row.tax_invoice_number || row.data?.tax_invoice_number) ||
            String(row.data?.status || "") === "Accepted";
          if (switchingCompany && isFinalized && !body.confirm_company_switch) {
            throw new ConcurrencyConflictError(
              `Cannot switch Issuing Company on finalized or Tax-Invoiced quotation ${row.data?.quotation_no || id}. Create a duplicate or new quotation instead.`,
              currentVer,
              { ...(row.data || {}), version: currentVer }
            );
          }

          const resolved = await resolveDocumentIssuingSnapshot({
            requestedCompanyId: body.issuing_company_id || prevCompanyId,
            existingDoc: {
              issuing_company_id: prevCompanyId,
              company_snapshot: companySnapshot,
            },
            preserveExistingSnapshot:
              (isFinalized || ["Sent", "Converted"].includes(String(row.data?.status || ""))) &&
              !switchingCompany &&
              Boolean(companySnapshot),
            userRole: auth.user.role,
            isAdmin,
            runner: client,
          });
          issuingCompanyId = resolved.issuing_company_id;
          companySnapshot = resolved.company_snapshot;

          if (body.auto_pi_number === true) {
            const allocPi = await allocateCompanyDocumentNumber(client, {
              companyId: issuingCompanyId,
              docType: "pi",
              dateStr: body.pi_date || body.date,
            });
            finalPiNo = allocPi.number;
          }

          if (body.auto_ti_number === true) {
            const allocTi = await allocateCompanyDocumentNumber(client, {
              companyId: issuingCompanyId,
              docType: "tax_invoice",
              dateStr: body.tax_invoice_date || body.date,
            });
            finalTiNo = allocTi.number;
          }

          if (finalTiNo) {
            finalTiNo = await assertAndRegisterTaxInvoice(client, {
              quoteId: row.id,
              gstin: companySnapshot?.gstin,
              dateStr: body.tax_invoice_date || body.date,
              invoiceNo: finalTiNo,
              companyId: issuingCompanyId,
            });
          }
        }

        const nextVer = currentVer + 1;
        const preservedDesignImage =
          body._lightweight === true || body.design_image_path === undefined
            ? row.data?.design_image_path || ""
            : body.design_image_path;
        const nextQuote = {
          ...body,
          id: row.id,
          design_image_path: preservedDesignImage,
          pi_number: finalPiNo,
          tax_invoice_number: finalTiNo,
          issuing_company_id: issuingCompanyId,
          company_snapshot: companySnapshot,
          version: nextVer,
        };
        delete nextQuote.auto_number;
        delete nextQuote.auto_pi_number;
        delete nextQuote.auto_ti_number;
        delete nextQuote.manual_number;
        delete nextQuote.confirm_company_switch;
        delete nextQuote._lightweight;
        delete nextQuote.has_design_image;
        delete nextQuote.is_revision;
        delete nextQuote.revision_base_no;
        delete nextQuote._isRevisionDraft;

        if (hasCompanyProfiles) {
          await client.query(
            `UPDATE quotes
             SET quotation_no = $1, date = $2, client_name = $3, pi_number = $4, tax_invoice_number = $5, total = $6, data = $7, version = $8, issuing_company_id = $9, company_snapshot = $10, updated_at = CURRENT_TIMESTAMP
             WHERE id = $11`,
            [
              nextQuote.quotation_no,
              nextQuote.date,
              nextQuote.client_name,
              finalPiNo,
              finalTiNo,
              Number(nextQuote.total) || 0,
              JSON.stringify(nextQuote),
              nextVer,
              issuingCompanyId,
              companySnapshot ? JSON.stringify(companySnapshot) : null,
              row.id,
            ]
          );
        } else {
          await client.query(
            `UPDATE quotes
             SET quotation_no = $1, date = $2, client_name = $3, total = $4, data = $5, version = $6, updated_at = CURRENT_TIMESTAMP
             WHERE id = $7`,
            [nextQuote.quotation_no, nextQuote.date, nextQuote.client_name, Number(nextQuote.total) || 0, JSON.stringify(nextQuote), nextVer, row.id]
          );
        }
        return nextQuote;
      } else {
        if (!hasPermission(auth.user, "quotations.create")) {
          throw new Error("Forbidden: Missing required permission (quotations.create)");
        }
        let issuingCompanyId = body.issuing_company_id || "primary";
        let companySnapshot = body.company_snapshot || null;
        if (hasCompanyProfiles) {
          const resolved = await resolveDocumentIssuingSnapshot({
            requestedCompanyId: body.issuing_company_id || null,
            userRole: auth.user.role,
            isAdmin,
            runner: client,
          });
          issuingCompanyId = resolved.issuing_company_id;
          companySnapshot = resolved.company_snapshot;
        }
        const nextQuote = {
          ...body,
          id: id || `q_${Date.now()}`,
          issuing_company_id: issuingCompanyId,
          company_snapshot: companySnapshot,
          version: 1,
        };
        if (hasCompanyProfiles) {
          await client.query(
            `INSERT INTO quotes (id, quotation_no, date, client_name, pi_number, tax_invoice_number, total, data, version, created_by_user_id, assigned_user_id, department_id, issuing_company_id, company_snapshot)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10, $11, $12, $13)`,
            [
              nextQuote.id,
              nextQuote.quotation_no,
              nextQuote.date,
              nextQuote.client_name,
              nextQuote.pi_number || "",
              nextQuote.tax_invoice_number || "",
              Number(nextQuote.total) || 0,
              JSON.stringify(nextQuote),
              auth.user.userId,
              body.assigned_user_id ? String(body.assigned_user_id) : auth.user.userId,
              auth.user.departmentId || null,
              issuingCompanyId,
              companySnapshot ? JSON.stringify(companySnapshot) : null,
            ]
          );
        } else {
          await client.query(
            `INSERT INTO quotes (id, quotation_no, date, client_name, total, data, version, created_by_user_id, assigned_user_id, department_id)
             VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9)`,
            [
              nextQuote.id,
              nextQuote.quotation_no,
              nextQuote.date,
              nextQuote.client_name,
              Number(nextQuote.total) || 0,
              JSON.stringify(nextQuote),
              auth.user.userId,
              body.assigned_user_id ? String(body.assigned_user_id) : auth.user.userId,
              auth.user.departmentId || null,
            ]
          );
        }
        return nextQuote;
      }
    });

    await syncClientFromQuote(updatedQuote);
    return NextResponse.json({ success: true, quote: updatedQuote });
  } catch (err: any) {
    if (err instanceof ConcurrencyConflictError) {
      return NextResponse.json(
        { error: err.message, code: "CONCURRENCY_CONFLICT", serverVersion: err.serverVersion, serverRecord: err.serverRecord },
        { status: 409 }
      );
    }
    const msg = String(err?.message || "Failed to create quotation.");
    if (msg.startsWith("Forbidden:")) {
      return NextResponse.json({ success: false, error: msg, code: "FORBIDDEN" }, { status: 403 });
    }
    if (msg.startsWith("CONFLICT:")) {
      return NextResponse.json({ success: false, error: msg.slice(9), code: "TAX_INVOICE_CONFLICT" }, { status: 409 });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 400 });
  }
}

// DELETE /api/quotes?id=...
export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "quotations.delete" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Missing quotation ID" }, { status: 400 });
    }

    if (!isDbConfigured()) {
      return dbUnavailableResponse("DATABASE_UNAVAILABLE: DATABASE_URL is not configured for persistent storage.");
    }

    await initDb();
    const targetRes = await query(
      `SELECT id, created_by_user_id, assigned_user_id, department_id
       FROM quotes
       WHERE id = $1 OR quotation_no = $1
       ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END
       LIMIT 1`,
      [id]
    );
    if (!targetRes) {
      return dbUnavailableResponse("DATABASE_UNAVAILABLE: Failed to delete quotation from persistent database.");
    }
    if (targetRes.rows.length === 0) {
      return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
    }
    if (!matchesQuotationScopeRow(auth.user, targetRes.rows[0], "delete")) {
      return NextResponse.json(
        { error: "Forbidden: You do not have permission to delete quotations outside your authorized scope.", code: "FORBIDDEN" },
        { status: 403 }
      );
    }
    const res = await query("DELETE FROM quotes WHERE id = $1", [targetRes.rows[0].id]);
    if (!res) {
      return dbUnavailableResponse("DATABASE_UNAVAILABLE: Failed to delete quotation from persistent database.");
    }
    return NextResponse.json({ success: true, deleted: targetRes.rows[0].id });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
