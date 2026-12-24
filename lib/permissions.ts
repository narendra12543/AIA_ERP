import { User } from "./types";

export type CanonicalRole = "Admin" | "Sales" | "Accounts" | "Purchase" | "Store" | "Staff";
export type RecordScope = "own" | "assigned" | "department" | "company";
export type ScopedModule = "quotations" | "purchase_orders" | "finance" | "expenses" | "employees";
export type RecordScopeMap = Partial<Record<ScopedModule, RecordScope>>;

export interface ConfidentialFieldPolicy {
  hide_manufacturing_cost?: boolean;
  hide_profit_margins?: boolean;
  hide_vendor_bank?: boolean;
  hide_employee_personal?: boolean;
}

export const SYSTEM_ROLE_SLUGS: CanonicalRole[] = [
  "Admin",
  "Sales",
  "Accounts",
  "Purchase",
  "Store",
  "Staff",
];

export function isSystemRoleSlug(slug?: string | null): boolean {
  const s = String(slug || "").trim().toLowerCase();
  return SYSTEM_ROLE_SLUGS.some((r) => r.toLowerCase() === s);
}

export type PermissionKey =
  | "overview.view"
  | "quotations.view_all"
  | "quotations.view_own"
  | "quotations.create"
  | "quotations.edit"
  | "quotations.revise"
  | "quotations.delete"
  | "quotations.export"
  | "proforma.create"
  | "tax_invoice.create"
  | "purchase_order.create"
  | "purchase_order.view_all"
  | "purchase_order.view_own"
  | "purchase_order.submit"
  | "purchase_order.approve"
  | "clients.view"
  | "clients.add"
  | "clients.edit"
  | "clients.delete"
  | "vendors.view"
  | "vendors.add"
  | "vendors.edit"
  | "vendors.delete"
  | "vendors.approve"
  | "vendors.bank_view"
  | "spec_profiles.view"
  | "spec_profiles.manage"
  | "company.manage"
  | "banking.manage"
  | "mail.view"
  | "mail.compose"
  | "mail.send"
  | "mail.sent_view"
  | "mail.templates"
  | "mail.signatures"
  | "mail.settings"
  | "mail.manage_accounts"
  | "mail.reply_forward"
  | "mail.attachments"
  | "mail.folders"
  | "mail.archive"
  | "mail.trash"
  | "mail.labels"
  | "mail.campaigns_view"
  | "mail.campaigns_manage"
  | "mail.campaigns_approve"
  | "mail.campaigns_send"
  | "connect.view"
  | "connect.message"
  | "connect.channels_manage"
  | "connect.announcements"
  | "connect.manage"
  | "calendar.view"
  | "calendar.create"
  | "calendar.manage"
  | "calendar.google_admin"
  | "reports.view"
  | "reports.export"
  | "reports.share"
  | "reports.request"
  | "reports.submit"
  | "reports.confidential"
  | "users.manage"
  | "permissions.manage"
  | "audit_logs.view"
  | "database.export"
  | "database.import"
  | "security.manage"
  | "finance.dashboard"
  | "finance.orders"
  | "finance.payments"
  | "finance.reports"
  | "finance.accounts"
  | "finance.export"
  | "employees.manage"
  | "expenses.view"
  | "expenses.view_own"
  | "expenses.create"
  | "expenses.submit"
  | "expenses.review"
  | "expenses.approve"
  | "expenses.reimburse"
  | "expenses.export"
  | "expenses.delete"
  | "reimbursements.reverse"
  | "advances.view"
  | "advances.manage"
  | "fixed_assets.view"
  | "fixed_assets.manage"
  | "fixed_assets.depreciate"
  | "finance.period_close"
  | "finance.period_reopen"
  | "finance.year_end_carry_forward"
  | "finance.opening_balances"
  | "finance.balances_view"
  | "accounting.activate"
  | "audit_logs.export"
  | "audit_logs.verify_integrity"
  | "crm.view"
  | "crm.manage"
  | "crm.assign"
  | "marketing.view"
  | "marketing.manage"
  | "marketing.approve"
  | "marketing.send"
  | "whatsapp.manual"
  | "whatsapp.api_send"
  | "projects.view"
  | "projects.manage"
  | "drawings.manage"
  | "drawings.approve"
  | "store.view"
  | "store.manage"
  | "store.adjust"
  | "store.adjust_approve"
  | "manufacture.view"
  | "manufacture.manage"
  | "manufacture.cost_view"
  | "quality.inspect"
  | "dispatch.manage"
  | "service.view"
  | "service.manage"
  | "amc.manage"
  | "tasks.view"
  | "tasks.manage"
  | "approvals.view"
  | "finance.ledger_post"
  | "people.leave_manage"
  | "people.leave_approve"
  | "portals.manage"
  | "workflows.manage"
  | "contacts.google_sync"
  | "contacts.google_write"
  | "contacts.shared_manage"
  | "aleads.view"
  | "aleads.brand_aven"
  | "aleads.brand_evora"
  | "aleads.discover"
  | "aleads.enrich_verify"
  | "aleads.assign"
  | "aleads.import"
  | "aleads.export"
  | "aleads.campaign_prepare"
  | "aleads.campaign_send"
  | "aleads.templates_manage"
  | "aleads.providers_manage"
  | "aleads.audit_view"
  | "hr.employees_view"
  | "hr.employees_manage"
  | "hr.onboarding_propose"
  | "hr.attendance_manage"
  | "hr.payroll_prepare"
  | "hr.payroll_approve"
  | "hr.recruitment_manage"
  | "hr.offboarding_manage"
  | "hr.confidential_view"
  | "reports.hr"
  | "delegation.manage";

export interface PermissionGroup {
  category: string;
  items: Array<{ key: PermissionKey; label: string; description: string }>;
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    category: "Overview & Quotations",
    items: [
      { key: "overview.view", label: "View Overview", description: "Access the ERP Overview dashboard" },
      { key: "quotations.view_all", label: "View All Quotations", description: "View every quotation in the database" },
      { key: "quotations.view_own", label: "View Own Quotations", description: "View only quotations created by the user" },
      { key: "quotations.create", label: "Create Quotations", description: "Create new quotations" },
      { key: "quotations.edit", label: "Edit Quotations", description: "Modify permitted quotations" },
      { key: "quotations.revise", label: "Revise Quotations", description: "Create quotation revisions (R1, R2...)" },
      { key: "quotations.delete", label: "Delete Quotations", description: "Permanently delete quotations" },
      { key: "quotations.export", label: "Generate PDFs", description: "Export quotation PDF documents" },
    ],
  },
  {
    category: "Invoices & Purchase Orders",
    items: [
      { key: "proforma.create", label: "Proforma Invoices", description: "Generate and export Proforma Invoices (PI)" },
      { key: "tax_invoice.create", label: "Tax Invoices", description: "Generate and export Tax Invoices (TI)" },
      { key: "purchase_order.create", label: "Purchase Orders", description: "Create and edit Purchase Order drafts" },
      { key: "purchase_order.view_all", label: "View All Purchase Orders", description: "View all supplier Purchase Orders" },
      { key: "purchase_order.view_own", label: "View Own Purchase Orders", description: "View Purchase Orders created by the user" },
      { key: "purchase_order.submit", label: "Submit Purchase Orders", description: "Submit Purchase Orders for Admin approval" },
      { key: "purchase_order.approve", label: "Approve Purchase Orders", description: "Approve, reject, or request changes on Purchase Orders" },
    ],
  },
  {
    category: "Clients, Vendors & Tech Specs",
    items: [
      { key: "clients.view", label: "View Clients", description: "Search and auto-fetch existing clients" },
      { key: "clients.add", label: "Add Clients", description: "Create new client master records" },
      { key: "clients.edit", label: "Edit Clients", description: "Update existing client records" },
      { key: "clients.delete", label: "Delete Clients", description: "Remove client master records" },
      { key: "vendors.view", label: "View Vendors", description: "View PO vendor master list" },
      { key: "vendors.add", label: "Add Vendors", description: "Create new PO vendor records" },
      { key: "vendors.edit", label: "Edit Vendors", description: "Update PO vendor details" },
      { key: "vendors.delete", label: "Delete Vendors", description: "Remove PO vendor records" },
      { key: "vendors.approve", label: "Approve Vendors", description: "Approve, reject, or block PO vendors" },
      { key: "vendors.bank_view", label: "View Vendor Bank & Docs", description: "Access private vendor bank details and KYC documents" },
      { key: "spec_profiles.view", label: "View Spec Profiles", description: "Use Technical Specification Profiles" },
      { key: "spec_profiles.manage", label: "Manage Spec Profiles", description: "Create, edit, or delete spec profiles" },
    ],
  },
  {
    category: "Company & Banking",
    items: [
      { key: "company.manage", label: "Manage Company Profile", description: "Modify company legal info, GSTIN, PAN, logo" },
      { key: "banking.manage", label: "Manage Bank Details", description: "Modify bank account, IFSC, and branch" },
    ],
  },
  {
    category: "Zoho Mail Center",
    items: [
      { key: "mail.view", label: "Access Mail Center", description: "Open the ERP Mail Center" },
      { key: "mail.compose", label: "Compose & Save Drafts", description: "Compose emails and save drafts" },
      { key: "mail.send", label: "Send Emails", description: "Send emails via Zoho Mail integration" },
      { key: "mail.sent_view", label: "View Sent Emails", description: "View sent email history" },
      { key: "mail.templates", label: "Manage Email Templates", description: "Create and edit reusable email templates" },
      { key: "mail.signatures", label: "Manage Signatures", description: "Create and edit email signatures" },
      { key: "mail.settings", label: "Mail Settings", description: "Configure Zoho Mail connection and signatures" },
      { key: "mail.manage_accounts", label: "Manage Mail Accounts", description: "Connect, disconnect, and assign company mailboxes" },
      { key: "mail.reply_forward", label: "Reply & Forward", description: "Reply, reply all, and forward mailbox emails" },
      { key: "mail.attachments", label: "Download Mail Attachments", description: "Preview and download incoming mail attachments" },
      { key: "mail.folders", label: "Manage Mail Folders", description: "Create and rename mailbox folders" },
      { key: "mail.archive", label: "Archive Emails", description: "Archive mailbox messages" },
      { key: "mail.trash", label: "Trash & Delete Emails", description: "Move emails to trash or permanently delete" },
      { key: "mail.labels", label: "Manage Mail Labels", description: "Apply and remove mailbox labels" },
      { key: "mail.campaigns_view", label: "View aMail Campaigns", description: "View campaign overview, contacts, and delivery reports" },
      { key: "mail.campaigns_manage", label: "Prepare aMail Campaigns", description: "Import contacts, build segments, and draft campaigns" },
      { key: "mail.campaigns_approve", label: "Approve aMail Campaigns", description: "Approve or reject scheduled marketing campaigns" },
      { key: "mail.campaigns_send", label: "Send aMail Campaigns", description: "Schedule, pause, resume, or trigger approved campaigns" },
    ],
  },
  {
    category: "aConnect & Calendar",
    items: [
      { key: "connect.view", label: "Access aConnect", description: "Access internal messaging, channels, and announcements" },
      { key: "connect.message", label: "Send Messages & Files", description: "Post messages, replies, reactions, and authorized files in aConnect" },
      { key: "connect.channels_manage", label: "Manage Channels & Groups", description: "Create and manage private groups and department channels" },
      { key: "connect.announcements", label: "Post Announcements", description: "Publish company announcements in aConnect" },
      { key: "connect.manage", label: "Administer aConnect", description: "Manage communication retention and workspace policies" },
      { key: "calendar.view", label: "View aCalendar & Meetings", description: "View personal, department, and company meetings" },
      { key: "calendar.create", label: "Schedule Meetings", description: "Create meetings, invite participants, and RSVP" },
      { key: "calendar.manage", label: "Manage Team Meetings", description: "Reschedule or cancel department/company meetings" },
      { key: "calendar.google_admin", label: "Manage Google Organizer", description: "Connect/disconnect organization Google Calendar & Meet integration" },
    ],
  },
  {
    category: "Management Reporting & Sharing",
    items: [
      { key: "reports.view", label: "View Management Reports", description: "Generate authorized management report previews" },
      { key: "reports.export", label: "Export Report PDF/Excel", description: "Export authorized reports as PDF, Excel, or CSV" },
      { key: "reports.share", label: "Share Reports Internally", description: "Share generated reports and records to aConnect" },
      { key: "reports.request", label: "Request Employee Reports", description: "Assign and review management report requests" },
      { key: "reports.submit", label: "Submit Assigned Reports", description: "Submit reports requested by managers" },
      { key: "reports.confidential", label: "Confidential Report Fields", description: "Include sensitive profitability/cost fields in reports" },
    ],
  },
  {
    category: "Finance & Operations",
    items: [
      { key: "finance.dashboard", label: "Financial Dashboard", description: "Access Finance & Operations KPIs and charts" },
      { key: "finance.orders", label: "Completed Orders", description: "Convert quotations and manage financial orders" },
      { key: "finance.payments", label: "Customer Payments", description: "Record and reverse customer receipts" },
      { key: "finance.accounts", label: "Accounts & Cash Flow", description: "Manage Cash/Bank register transactions" },
      { key: "finance.reports", label: "Financial Reports", description: "View financial & profitability reports" },
      { key: "finance.export", label: "Export Financial Data", description: "Export authorized CSV/Excel financial reports" },
      { key: "employees.manage", label: "Manage Employees", description: "View and update employee profiles & IDs" },
    ],
  },
  {
    category: "Employee Expense Management",
    items: [
      { key: "expenses.submit", label: "Submit Own Expenses", description: "Submit personal expense claims and receipts" },
      { key: "expenses.view_own", label: "View Own Expenses", description: "View own expense and reimbursement history" },
      { key: "expenses.view", label: "View All Expenses", description: "View company-wide expense register" },
      { key: "expenses.create", label: "Create Expense Entries", description: "Create expense entries" },
      { key: "expenses.review", label: "Review Expenses", description: "Review and classify employee claims" },
      { key: "expenses.approve", label: "Approve Expenses", description: "Approve, reject, or request changes on claims" },
      { key: "expenses.reimburse", label: "Record Reimbursements", description: "Record employee reimbursement payouts" },
      { key: "expenses.export", label: "Export Expense Reports", description: "Export monthly/FY expense summaries" },
      { key: "expenses.delete", label: "Delete/Cancel Draft Expenses", description: "Cancel or remove own unapproved draft expense claims" },
      { key: "reimbursements.reverse", label: "Reverse Reimbursements", description: "Reverse posted employee reimbursement payouts with reason" },
      { key: "advances.view", label: "View Employee Advances", description: "View own or authorized employee advance balances and settlements" },
      { key: "advances.manage", label: "Manage Employee Advances", description: "Issue employee advances, record returns, and adjust expenses" },
    ],
  },
  {
    category: "Administration & Security",
    items: [
      { key: "users.manage", label: "Manage Users", description: "Create, activate/deactivate, reset passwords" },
      { key: "permissions.manage", label: "Manage Permissions", description: "Configure role and user permissions" },
      { key: "audit_logs.view", label: "View Audit Logs", description: "Inspect security and business audit logs" },
      { key: "audit_logs.export", label: "Export Audit Logs", description: "Download financial audit trail & Audit Pack packages" },
      { key: "audit_logs.verify_integrity", label: "Verify Audit Chain Integrity", description: "Run cryptographic audit hash-chain & tamper checks" },
      { key: "database.export", label: "Export Database", description: "Export quotation database records" },
      { key: "database.import", label: "Import Database", description: "Run Excel/JSON database imports" },
      { key: "security.manage", label: "Security Policies", description: "Configure password expiry and AI policies" },
    ],
  },
  {
    category: "V3 CRM, Marketing & Operations",
    items: [
      { key: "crm.view", label: "View aCRM", description: "View leads, enquiries, pipeline & Customer 360" },
      { key: "crm.manage", label: "Manage aCRM", description: "Create and update leads, follow-ups & site visits" },
      { key: "crm.assign", label: "Assign CRM Leads", description: "Reassign enquiries & targets across Sales" },
      { key: "marketing.view", label: "View aMarketing", description: "Access unified Email & WhatsApp marketing workspace" },
      { key: "marketing.manage", label: "Prepare Marketing", description: "Build multi-channel campaigns & segments" },
      { key: "marketing.approve", label: "Approve Marketing", description: "Approve marketing campaigns & budgets" },
      { key: "marketing.send", label: "Launch Marketing", description: "Schedule and launch approved campaigns" },
      { key: "whatsapp.manual", label: "Manual WhatsApp Prep", description: "Prepare manual prefilled WhatsApp links" },
      { key: "whatsapp.api_send", label: "WhatsApp Cloud API", description: "Send approved Meta WhatsApp Cloud templates" },
      { key: "projects.view", label: "View aProject", description: "View project execution & milestones" },
      { key: "projects.manage", label: "Manage aProject", description: "Manage projects, tasks & site handovers" },
      { key: "drawings.manage", label: "Manage Drawings", description: "Upload engineering drawing revisions" },
      { key: "drawings.approve", label: "Approve Drawings", description: "Approve GA & production drawings" },
      { key: "store.view", label: "View aStore", description: "View warehouses, stock levels & ledger" },
      { key: "store.manage", label: "Store GRN & Issues", description: "Process GRNs, material issues & transfers" },
      { key: "store.adjust", label: "Propose Stock Adjustments", description: "Create stock adjustment requests" },
      { key: "store.adjust_approve", label: "Approve Stock Adjustments", description: "Approve physical stock adjustments" },
      { key: "manufacture.view", label: "View aManufacture", description: "View BOMs, MRP & work orders" },
      { key: "manufacture.manage", label: "Manage Production", description: "Manage BOMs, work orders & job cards" },
      { key: "manufacture.cost_view", label: "View Mfg Costing", description: "View BOM & work order cost breakdowns" },
      { key: "quality.inspect", label: "Quality Inspection", description: "Perform QC checklists & defect reporting" },
      { key: "dispatch.manage", label: "Dispatch & Delivery", description: "Generate challans & record site dispatches" },
      { key: "service.view", label: "View aService", description: "View installed equipment, warranties & tickets" },
      { key: "service.manage", label: "Manage Service Tickets", description: "Assign technicians & close service visits" },
      { key: "amc.manage", label: "Manage AMC Contracts", description: "Create and renew customer AMC contracts" },
      { key: "tasks.view", label: "View Shared Tasks", description: "View assigned cross-module tasks" },
      { key: "tasks.manage", label: "Manage Shared Tasks", description: "Create, assign & close shared tasks" },
      { key: "approvals.view", label: "Access Approval Centre", description: "View authorized pending business approvals" },
      { key: "finance.ledger_post", label: "Post Ledger Entries", description: "Manage chart of accounts & double-entry journals" },
      { key: "finance.balances_view", label: "View Account Balances", description: "View Cash, Bank, and General Ledger balances" },
      { key: "finance.opening_balances", label: "Manage Opening Balances", description: "Enter and verify opening balances & physical cash counts" },
      { key: "finance.period_close", label: "Close Accounting Periods", description: "Run monthly pre-close validation and lock periods" },
      { key: "finance.period_reopen", label: "Reopen Closed Periods", description: "Reopen locked monthly/FY accounting periods with reason" },
      { key: "finance.year_end_carry_forward", label: "FY Closing & Carry Forward", description: "Post year-end closing & opening balance carry forward" },
      { key: "accounting.activate", label: "Activate Double-Entry Mode", description: "Enable double-entry posting after opening balance verification" },
      { key: "fixed_assets.view", label: "View Fixed Assets", description: "View Fixed Assets Register and depreciation logs" },
      { key: "fixed_assets.manage", label: "Manage Fixed Assets", description: "Register and dispose fixed assets" },
      { key: "fixed_assets.depreciate", label: "Run Asset Depreciation", description: "Post authorized book depreciation journals" },
      { key: "people.leave_manage", label: "Manage Leave & Assets", description: "Request leave & view employee workspace" },
      { key: "people.leave_approve", label: "Approve Leave Requests", description: "Approve department employee leave" },
      { key: "portals.manage", label: "Manage External Portals", description: "Manage customer/vendor portal invites" },
      { key: "workflows.manage", label: "Workflow Automation", description: "Configure background automation rules" },
      { key: "contacts.google_sync", label: "Sync Personal Google Contacts", description: "Connect and sync own Google Contacts (read-only)" },
      { key: "contacts.google_write", label: "Write Back to Google Contacts", description: "Explicit opt-in permission to create/update own Google Contacts" },
      { key: "contacts.shared_manage", label: "Manage Shared Business Contacts", description: "Mark synced contacts as shared company directory contacts" },
    ],
  },
  {
    category: "aLeads — Business Intelligence & Marketing",
    items: [
      { key: "aleads.view", label: "Access aLeads Workspace", description: "Open aLeads discovery, directory, and follow-ups" },
      { key: "aleads.brand_aven", label: "Access AVEN Leads", description: "View and manage AVEN Industrial Automation leads and campaigns" },
      { key: "aleads.brand_evora", label: "Access EVORA Leads", description: "View and manage EVORA Industrial Solutions leads and campaigns" },
      { key: "aleads.discover", label: "Run Lead Discovery", description: "Execute permitted business discovery jobs" },
      { key: "aleads.enrich_verify", label: "Verify & Enrich Contacts", description: "Verify contacts, merge duplicates, and run permitted website lookups" },
      { key: "aleads.assign", label: "Assign Leads & Follow-ups", description: "Assign leads and schedule follow-up reminders" },
      { key: "aleads.import", label: "Authorized Dataset Import", description: "Import XLSX/CSV lead datasets with consent attestation" },
      { key: "aleads.export", label: "Export Branded Workbooks", description: "Export authorized XLSX/CSV lead workbooks" },
      { key: "aleads.campaign_prepare", label: "Prepare aLeads Campaigns", description: "Prepare WhatsApp drafts and aMail campaign recipient lists" },
      { key: "aleads.campaign_send", label: "Trigger Authorized Sending", description: "Confirm and execute authorized campaign sends" },
      { key: "aleads.templates_manage", label: "Manage Brand Templates", description: "Configure AVEN and EVORA templates, logos, and brochures" },
      { key: "aleads.providers_manage", label: "Manage Discovery Providers", description: "Configure Google Places API keys, budgets, quotas, and kill switches" },
      { key: "aleads.audit_view", label: "View aLeads Audit & Usage", description: "Inspect provider usage, budgets, and source provenance" },
    ],
  },
  {
    category: "Enterprise HR, Payroll & Delegated Authority",
    items: [
      { key: "hr.employees_view", label: "View Employee Master", description: "View unified ERP & non-ERP employee master directory" },
      { key: "hr.employees_manage", label: "Manage Employee Master", description: "Create & maintain employee master records and non-ERP worker profiles" },
      { key: "hr.onboarding_propose", label: "Propose ERP Onboarding", description: "Submit HR onboarding & role proposals for Administrator activation" },
      { key: "hr.attendance_manage", label: "Manage Attendance & Holidays", description: "Manage attendance register, site/remote modes, regularizations & holidays" },
      { key: "hr.payroll_prepare", label: "Prepare Payroll & Payslips", description: "Manage salary structures, compute monthly payroll runs & payslips" },
      { key: "hr.payroll_approve", label: "Approve & Pay Payroll", description: "Verify, approve & mark monthly payroll runs paid with bank Ref/UTR" },
      { key: "hr.recruitment_manage", label: "Manage Recruitment Pipeline", description: "Track candidates, offers & convert hires to Employee Master" },
      { key: "hr.offboarding_manage", label: "Manage Controlled Offboarding", description: "Coordinate exit checklists, work handover & full-and-final settlement" },
      { key: "hr.confidential_view", label: "View Confidential HR Docs", description: "View masked IDs and HR employment records (subject to personal policy)" },
      { key: "reports.hr", label: "View & Export HR Reports", description: "Access Employee, Attendance, Leave, Payroll & Offboarding registers in aReports" },
      { key: "delegation.manage", label: "Manage Delegated Authority", description: "Delegate own permitted approvals within scoped monetary limits & expiry" },
    ],
  },
];

export const ALL_PERMISSIONS: PermissionKey[] = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.key));

export const DEFAULT_SALES_PERMISSIONS: PermissionKey[] = [
  "quotations.view_own",
  "quotations.view_all",
  "quotations.create",
  "quotations.edit",
  "quotations.revise",
  "quotations.export",
  "proforma.create",
  "clients.view",
  "clients.add",
  "spec_profiles.view",
  "mail.view",
  "mail.compose",
  "mail.send",
  "mail.sent_view",
  "expenses.submit",
  "expenses.view_own",
  "expenses.create",
  "expenses.delete",
  "advances.view",
  "connect.view",
  "connect.message",
  "calendar.view",
  "calendar.create",
  "reports.submit",
  "whatsapp.manual",
  "contacts.google_sync",
  "aleads.view",
  "aleads.brand_aven",
  "aleads.discover",
  "aleads.enrich_verify",
  "aleads.assign",
  "aleads.export",
  "aleads.campaign_prepare",
];

export const DEFAULT_ACCOUNTS_PERMISSIONS: PermissionKey[] = [
  "finance.dashboard",
  "finance.orders",
  "finance.payments",
  "finance.accounts",
  "finance.balances_view",
  "finance.opening_balances",
  "finance.reports",
  "finance.export",
  "fixed_assets.view",
  "fixed_assets.manage",
  "advances.view",
  "advances.manage",
  "expenses.view",
  "expenses.review",
  "expenses.reimburse",
  "reimbursements.reverse",
  "expenses.submit",
  "expenses.view_own",
  "expenses.create",
  "expenses.delete",
  "expenses.export",
  "clients.view",
  "mail.view",
  "mail.compose",
  "mail.send",
  "mail.sent_view",
  "connect.view",
  "connect.message",
  "calendar.view",
  "calendar.create",
  "reports.submit",
  "contacts.google_sync",
];

export const DEFAULT_PURCHASE_PERMISSIONS: PermissionKey[] = [
  "purchase_order.create",
  "purchase_order.view_own",
  "purchase_order.submit",
  "quotations.export", // Required by locked /api/export-pdf renderer; non-PO exports are blocked for Purchase in authorize-export
  "vendors.view",
  "vendors.add",
  "vendors.edit",
  "mail.view",
  "mail.compose",
  "mail.send",
  "mail.sent_view",
  "expenses.submit",
  "expenses.view_own",
  "expenses.create",
  "expenses.delete",
  "advances.view",
  "connect.view",
  "connect.message",
  "calendar.view",
  "calendar.create",
  "reports.submit",
  "contacts.google_sync",
];

export const DEFAULT_STORE_PERMISSIONS: PermissionKey[] = [
  "mail.view",
  "mail.compose",
  "mail.send",
  "mail.sent_view",
  "expenses.submit",
  "expenses.view_own",
  "expenses.create",
  "expenses.delete",
  "advances.view",
  "connect.view",
  "connect.message",
  "calendar.view",
  "calendar.create",
  "reports.submit",
  "contacts.google_sync",
];

export const DEFAULT_STAFF_PERMISSIONS: PermissionKey[] = [
  "mail.view",
  "mail.compose",
  "mail.send",
  "mail.sent_view",
  "expenses.submit",
  "expenses.view_own",
  "expenses.create",
  "expenses.delete",
  "advances.view",
  "connect.view",
  "connect.message",
  "calendar.view",
  "calendar.create",
  "reports.submit",
  "contacts.google_sync",
];

export function normalizeRole(role?: string | null): CanonicalRole {
  const r = String(role || "").trim().toLowerCase();
  if (r === "admin") return "Admin";
  if (r === "sales") return "Sales";
  if (r === "accounts") return "Accounts";
  if (r === "purchase") return "Purchase";
  if (r === "store") return "Store";
  return "Staff";
}

export function getDefaultPermissionsForRole(role?: string | null): PermissionKey[] {
  const canon = normalizeRole(role);
  if (canon === "Admin") return ALL_PERMISSIONS;
  if (canon === "Sales") return DEFAULT_SALES_PERMISSIONS;
  if (canon === "Accounts") return DEFAULT_ACCOUNTS_PERMISSIONS;
  if (canon === "Purchase") return DEFAULT_PURCHASE_PERMISSIONS;
  if (canon === "Store") return DEFAULT_STORE_PERMISSIONS;
  return DEFAULT_STAFF_PERMISSIONS;
}

export function resolveEffectivePermissions(
  user?: (Pick<User, "role" | "permissions"> & { rolePermissions?: string[] | null; roleSlug?: string | null }) | null
): Set<PermissionKey> {
  if (!user) return new Set();
  if (normalizeRole(user.role) === "Admin" || String(user.roleSlug || "").trim().toLowerCase() === "admin") {
    return new Set(ALL_PERMISSIONS);
  }
  const rawList: string[] =
    Array.isArray(user.permissions) && user.permissions.length > 0
      ? user.permissions
      : Array.isArray(user.rolePermissions)
      ? user.rolePermissions
      : getDefaultPermissionsForRole(user.role);

  const normalized = new Set<PermissionKey>();
  for (const p of rawList) {
    if (p === "quotations.edit_all") {
      normalized.add("quotations.edit");
      normalized.add("quotations.view_all");
    } else if (p === "quotations.edit_own") {
      normalized.add("quotations.edit");
      normalized.add("quotations.view_own");
    } else {
      normalized.add(p as PermissionKey);
    }
  }
  return normalized;
}

export function getRecordScopeForModule(
  user: {
    role?: string | null;
    roleSlug?: string | null;
    permissions?: string[];
    rolePermissions?: string[] | null;
    recordScopes?: RecordScopeMap | null;
  } | null | undefined,
  mod: ScopedModule,
  fallback: RecordScope = "own"
): RecordScope {
  if (!user) return "own";
  if (normalizeRole(user.role) === "Admin" || String(user.roleSlug || "").toLowerCase() === "admin") {
    return "company";
  }
  const rawExplicit = String(user.recordScopes?.[mod] || "").toLowerCase();
  const explicit: RecordScope | null =
    rawExplicit === "all"
      ? "company"
      : ["own", "assigned", "department", "company"].includes(rawExplicit)
      ? (rawExplicit as RecordScope)
      : null;

  const rawPerms =
    Array.isArray(user.permissions) && user.permissions.length > 0
      ? user.permissions
      : Array.isArray(user.rolePermissions) && user.rolePermissions.length > 0
      ? user.rolePermissions
      : getDefaultPermissionsForRole(user.role);

  if (mod === "quotations") {
    const canViewAll = rawPerms.includes("quotations.view_all") || rawPerms.includes("quotations.edit_all");
    if (!canViewAll) {
      if (explicit === "assigned" || explicit === "department") return explicit;
      return "own";
    }
    if (explicit) return explicit;
    return "company";
  }
  if (mod === "purchase_orders") {
    const canViewAllPo = rawPerms.includes("purchase_order.view_all") || rawPerms.includes("purchase_order.approve");
    if (!canViewAllPo) {
      if (explicit === "assigned" || explicit === "department") return explicit;
      return "own";
    }
    if (explicit) return explicit;
    return "company";
  }
  if (explicit) return explicit;
  return fallback;
}

export function getQuotationActionScope(
  user: {
    role?: string | null;
    roleSlug?: string | null;
    permissions?: string[];
    rolePermissions?: string[] | null;
    recordScopes?: RecordScopeMap | null;
  } | null | undefined,
  action: "view" | "edit" | "delete" | "revise" = "view"
): RecordScope {
  if (!user) return "own";
  if (normalizeRole(user.role) === "Admin" || String(user.roleSlug || "").toLowerCase() === "admin") {
    return "company";
  }
  const rawPerms =
    Array.isArray(user.permissions) && user.permissions.length > 0
      ? user.permissions
      : Array.isArray(user.rolePermissions) && user.rolePermissions.length > 0
      ? user.rolePermissions
      : getDefaultPermissionsForRole(user.role);

  const viewScope = getRecordScopeForModule(user, "quotations", "own");
  if (action === "edit" || action === "delete") {
    const hasEditOwnAlias =
      rawPerms.includes("quotations.edit_own") &&
      !rawPerms.includes("quotations.edit_all") &&
      !rawPerms.includes("quotations.edit");
    if (hasEditOwnAlias) return "own";
  }
  return viewScope;
}

export function redactOrderConfidentialFields(
  order: any,
  policy?: ConfidentialFieldPolicy | null
): any {
  if (!order || !policy) return order;
  const copy = { ...order };
  if (policy.hide_manufacturing_cost) {
    delete copy.total_product_cost;
    delete copy.direct_cost;
    delete copy.estimated_cost;
    delete copy.estimated_material_cost;
    delete copy.actual_material_cost;
    if (Array.isArray(copy.items)) {
      copy.items = copy.items.map((it: any) => {
        const { manufacturing_cost, manufacturing_cost_unit, total_cost, unit_cost, cost_price, gross_profit, profit_pct, ...rest } = it;
        return rest;
      });
    }
  }
  if (policy.hide_profit_margins) {
    delete copy.gross_profit;
    delete copy.gross_profit_margin;
    delete copy.net_profit;
    delete copy.total_project_profit;
    delete copy.maintenance_profit;
    delete copy.maint_profit;
    if (Array.isArray(copy.items)) {
      copy.items = copy.items.map((it: any) => {
        const { gross_profit, profit_pct, ...rest } = it;
        return rest;
      });
    }
  }
  return copy;
}

export function hasPermission(
  user: (Pick<User, "role" | "permissions"> & { rolePermissions?: string[] | null; roleSlug?: string | null }) | null | undefined,
  perm: PermissionKey
): boolean {
  if (!user) return false;
  if (normalizeRole(user.role) === "Admin" || String(user.roleSlug || "").toLowerCase() === "admin") return true;
  return resolveEffectivePermissions(user).has(perm);
}

export type AdminSectionId = "smtp" | "ai" | "infra" | "integrations" | "company" | "security" | "roles" | "org";

export type NavigableAppView =
  | "overview"
  | "crm"
  | "aleads"
  | "quotation"
  | "marketing"
  | "projects"
  | "purchase_orders"
  | "store"
  | "manufacture"
  | "service"
  | "challans"
  | "finance"
  | "reports_hub"
  | "staff_portal"
  | "people"
  | "mail"
  | "connect"
  | "approvals"
  | "tasks"
  | "settings"
  | "personal_settings"
  | "help";

type PermissionSubject =
  | (Pick<User, "role" | "permissions"> & {
      rolePermissions?: string[] | null;
      roleSlug?: string | null;
      workspaceLabel?: string | null;
      must_change_password?: boolean;
      onboarding_required?: boolean;
    })
  | null
  | undefined;

export const ROLE_WORKSPACE_LABELS: Record<string, string> = {
  admin: "aAdmin",
  sales: "aSales",
  accounts: "aAccounts",
  purchase: "aPurchase",
  store: "aStore",
  staff: "aStaff",
  hr: "aHR",
  production: "aProduction",
  engineering: "aEngineering",
  projects: "aProjects",
  quality: "aQuality",
  marketing: "aMarketing",
  service: "aService",
  logistics: "aLogistics",
};

const RESERVED_GLOBAL_WORKSPACE_LABELS = new Set([
  "aadmin",
  "adash",
  "aquote",
  "afinance",
  "aexpense",
  "amail",
  "aconnect",
  "asettings",
  "ahelp",
]);

export function validateWorkspaceLabelInput(raw?: string | null): {
  valid: boolean;
  label: string | null;
  error?: string;
} {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { valid: true, label: null };
  if (trimmed.toLowerCase() === "aadmin") {
    return { valid: false, label: null, error: "The workspace label 'aAdmin' is strictly reserved for the canonical Admin role." };
  }
  if (RESERVED_GLOBAL_WORKSPACE_LABELS.has(trimmed.toLowerCase())) {
    return { valid: false, label: null, error: `Workspace label '${trimmed}' is reserved by a core module.` };
  }
  if (!/^a[A-Z][A-Za-z0-9]{1,22}$/.test(trimmed)) {
    return {
      valid: false,
      label: null,
      error: "Workspace label must start with 'a' followed by a capital letter and alphanumeric characters (e.g. aOperations).",
    };
  }
  return { valid: true, label: trimmed };
}

export function isCanonicalAdminSubject(user: PermissionSubject): boolean {
  if (!user) return false;
  return (
    normalizeRole(user.role) === "Admin" ||
    String(user.roleSlug || "").trim().toLowerCase() === "admin"
  );
}

/**
 * Dynamically resolve the role-aware management workspace label.
 * Security rule: NEVER returns "aAdmin" for non-Admin users.
 */
export function resolveRoleWorkspaceLabel(user: PermissionSubject): string {
  if (!user) return "aStaff";
  if (isCanonicalAdminSubject(user)) return "aAdmin";

  const customChecked = validateWorkspaceLabelInput(user.workspaceLabel);
  if (customChecked.valid && customChecked.label) {
    return customChecked.label;
  }

  const slug = String(user.roleSlug || user.role || "")
    .trim()
    .toLowerCase();
  if (slug && ROLE_WORKSPACE_LABELS[slug] && slug !== "admin") {
    return ROLE_WORKSPACE_LABELS[slug];
  }

  const cleanTokens = slug
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const [k, label] of Object.entries(ROLE_WORKSPACE_LABELS)) {
    if (k !== "admin" && cleanTokens.includes(k)) {
      return label;
    }
  }

  if (cleanTokens.length > 0) {
    const pascal = cleanTokens
      .map((t) => t.charAt(0).toUpperCase() + t.slice(1))
      .join("")
      .slice(0, 20);
    const candidate = `a${pascal}`;
    if (candidate.toLowerCase() !== "aadmin") {
      return candidate;
    }
  }

  const canon = normalizeRole(user.role);
  return canon === "Admin" ? "aStaff" : ROLE_WORKSPACE_LABELS[canon.toLowerCase()] || "aStaff";
}

export interface ManagementWorkspaceNavInfo {
  canAccess: boolean;
  label: string;
  showSidebarEntry: boolean;
  integratedIntoView: "purchase_orders" | "staff_portal" | null;
}

/**
 * Prevent duplicate sidebar labels when a role's dynamic workspace label (e.g. "aPurchase")
 * already matches an active module the user accesses in the sidebar.
 */
export function getManagementWorkspaceNav(user: PermissionSubject): ManagementWorkspaceNavInfo {
  const canAccess = canAccessAdminWorkspace(user);
  const label = resolveRoleWorkspaceLabel(user);
  if (!canAccess) {
    return { canAccess: false, label, showSidebarEntry: false, integratedIntoView: null };
  }
  if (!isCanonicalAdminSubject(user)) {
    if (label === "aPurchase" && canAccessPurchaseOrders(user)) {
      return { canAccess: true, label, showSidebarEntry: false, integratedIntoView: "purchase_orders" };
    }
    if (label === "aStore" && isStaffPortalOnlyUser(user)) {
      return { canAccess: true, label, showSidebarEntry: false, integratedIntoView: "staff_portal" };
    }
  }
  return { canAccess: true, label, showSidebarEntry: true, integratedIntoView: null };
}

export function getAuthorizedAdminSections(user: PermissionSubject): AdminSectionId[] {
  if (!user) return [];
  const sections: AdminSectionId[] = [];
  if (hasPermission(user, "mail.manage_accounts")) {
    sections.push("smtp");
  }
  if (hasPermission(user, "security.manage")) {
    sections.push("ai");
    sections.push("infra");
  }
  if (
    hasPermission(user, "security.manage") ||
    hasPermission(user, "mail.manage_accounts") ||
    hasPermission(user, "calendar.google_admin")
  ) {
    sections.push("integrations");
  }
  if (hasPermission(user, "company.manage")) {
    sections.push("company");
  }
  if (hasPermission(user, "security.manage")) {
    sections.push("security");
  }
  if (hasPermission(user, "permissions.manage") || hasPermission(user, "users.manage")) {
    sections.push("roles");
  }
  if (hasPermission(user, "employees.manage") || hasPermission(user, "users.manage")) {
    sections.push("org");
  }
  return sections;
}

export function canAccessAdminWorkspace(user: PermissionSubject): boolean {
  return getAuthorizedAdminSections(user).length > 0;
}

export function canAccessOverview(user: PermissionSubject): boolean {
  return hasPermission(user, "overview.view");
}

export function canAccessQuotations(user: PermissionSubject): boolean {
  return hasPermission(user, "quotations.view_all") || hasPermission(user, "quotations.view_own");
}

export function canAccessPurchaseOrders(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "purchase_order.create") ||
    hasPermission(user, "purchase_order.view_all") ||
    hasPermission(user, "purchase_order.view_own") ||
    hasPermission(user, "purchase_order.approve")
  );
}

export function canAccessFinance(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "finance.dashboard") ||
    hasPermission(user, "finance.orders") ||
    hasPermission(user, "expenses.view")
  );
}

export function canAccessReportsHub(user: PermissionSubject): boolean {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "reports.view") ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "reports.export") ||
    hasPermission(user, "reports.confidential") ||
    hasPermission(user, "reports.hr")
  );
}

export function canAccessDeliveryChallans(user: PermissionSubject): boolean {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "dispatch.manage") ||
    hasPermission(user, "finance.orders") ||
    hasPermission(user, "manufacture.view") ||
    hasPermission(user, "store.view")
  );
}

export function canAccessOwnExpenses(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "expenses.view_own") ||
    hasPermission(user, "expenses.create") ||
    hasPermission(user, "expenses.submit")
  );
}

export function canAccessMail(user: PermissionSubject): boolean {
  return hasPermission(user, "mail.view") || hasPermission(user, "mail.send");
}

export function isCampaignPolicyEligibleRole(user: PermissionSubject): boolean {
  if (!user) return false;
  if (isCanonicalAdminSubject(user)) return true;
  return normalizeRole(user.role) === "Sales";
}

export function canAccessCampaigns(user: PermissionSubject): boolean {
  if (!isCampaignPolicyEligibleRole(user)) return false;
  return (
    hasPermission(user, "mail.campaigns_view") ||
    hasPermission(user, "mail.campaigns_manage") ||
    hasPermission(user, "mail.campaigns_approve") ||
    hasPermission(user, "mail.campaigns_send")
  );
}

export function canAccessConnect(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "connect.view") ||
    hasPermission(user, "connect.message") ||
    hasPermission(user, "connect.channels_manage") ||
    hasPermission(user, "connect.announcements") ||
    hasPermission(user, "connect.manage") ||
    hasPermission(user, "calendar.view")
  );
}

export function canAccessCalendar(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "calendar.view") ||
    hasPermission(user, "calendar.create") ||
    hasPermission(user, "calendar.manage") ||
    hasPermission(user, "calendar.google_admin")
  );
}

export function isStaffPortalOnlyUser(user: PermissionSubject): boolean {
  if (!user) return false;
  return (
    !canAccessOverview(user) &&
    !canAccessQuotations(user) &&
    !canAccessPurchaseOrders(user) &&
    !canAccessFinance(user) &&
    !canAccessAdminWorkspace(user)
  );
}

export function canAccessCrm(user: PermissionSubject): boolean {
  return hasPermission(user, "crm.view") || hasPermission(user, "crm.manage") || hasPermission(user, "crm.assign");
}

export function canAccessALeads(user: PermissionSubject): boolean {
  if (!user) return false;
  if (isCanonicalAdminSubject(user)) return true;
  const hasBrand = hasPermission(user, "aleads.brand_aven") || hasPermission(user, "aleads.brand_evora");
  return hasBrand && (hasPermission(user, "aleads.view") || hasPermission(user, "aleads.discover"));
}

export function getAuthorizedALeadsBrands(user: PermissionSubject): Array<"AVEN" | "EVORA"> {
  if (!user) return [];
  if (isCanonicalAdminSubject(user)) return ["AVEN", "EVORA"];
  const out: Array<"AVEN" | "EVORA"> = [];
  if (hasPermission(user, "aleads.brand_aven")) out.push("AVEN");
  if (hasPermission(user, "aleads.brand_evora")) out.push("EVORA");
  return out;
}

export function canAccessALeadsBrand(user: PermissionSubject, brand: "AVEN" | "EVORA" | "BOTH"): boolean {
  if (!user) return false;
  if (isCanonicalAdminSubject(user)) return true;
  if (brand === "AVEN") return hasPermission(user, "aleads.brand_aven");
  if (brand === "EVORA") return hasPermission(user, "aleads.brand_evora");
  return hasPermission(user, "aleads.brand_aven") && hasPermission(user, "aleads.brand_evora");
}

export function canAccessMarketing(user: PermissionSubject): boolean {
  return (
    canAccessCampaigns(user) ||
    hasPermission(user, "marketing.view") ||
    hasPermission(user, "marketing.manage") ||
    hasPermission(user, "marketing.approve") ||
    hasPermission(user, "marketing.send")
  );
}

export function canAccessProjects(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "projects.view") ||
    hasPermission(user, "projects.manage") ||
    hasPermission(user, "drawings.manage") ||
    hasPermission(user, "drawings.approve")
  );
}

export function canAccessStore(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "store.view") ||
    hasPermission(user, "store.manage") ||
    hasPermission(user, "store.adjust") ||
    hasPermission(user, "store.adjust_approve")
  );
}

export function canAccessManufacture(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "manufacture.view") ||
    hasPermission(user, "manufacture.manage") ||
    hasPermission(user, "quality.inspect") ||
    hasPermission(user, "dispatch.manage")
  );
}

export function canAccessService(user: PermissionSubject): boolean {
  return hasPermission(user, "service.view") || hasPermission(user, "service.manage") || hasPermission(user, "amc.manage");
}

export function canAccessPeople(user: PermissionSubject): boolean {
  return (
    canAccessPersonalSettings(user) ||
    hasPermission(user, "employees.manage") ||
    hasPermission(user, "hr.employees_view") ||
    hasPermission(user, "hr.employees_manage") ||
    hasPermission(user, "hr.attendance_manage") ||
    hasPermission(user, "hr.payroll_prepare") ||
    hasPermission(user, "hr.payroll_approve") ||
    hasPermission(user, "hr.recruitment_manage") ||
    hasPermission(user, "hr.offboarding_manage") ||
    hasPermission(user, "people.leave_manage") ||
    hasPermission(user, "people.leave_approve")
  );
}

export function canAccessHrReports(user: PermissionSubject): boolean {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "reports.hr") ||
    hasPermission(user, "hr.employees_view") ||
    hasPermission(user, "hr.payroll_prepare") ||
    hasPermission(user, "hr.payroll_approve") ||
    hasPermission(user, "employees.manage")
  );
}

export function canAccessApprovals(user: PermissionSubject): boolean {
  return (
    hasPermission(user, "approvals.view") ||
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "expenses.approve") ||
    hasPermission(user, "mail.campaigns_approve") ||
    hasPermission(user, "marketing.approve") ||
    hasPermission(user, "drawings.approve") ||
    hasPermission(user, "store.adjust_approve") ||
    hasPermission(user, "people.leave_approve") ||
    hasPermission(user, "vendors.approve") ||
    hasPermission(user, "security.manage")
  );
}

export function canAccessTasks(user: PermissionSubject): boolean {
  return canAccessPersonalSettings(user) || hasPermission(user, "tasks.view") || hasPermission(user, "tasks.manage") || isCanonicalAdminSubject(user);
}

export function canAccessPersonalSettings(user: PermissionSubject): boolean {
  if (!user) return false;
  if (user.must_change_password || user.onboarding_required) return false;
  return true;
}

export function canAccessErpView(user: PermissionSubject, view: NavigableAppView): boolean {
  if (!user) return false;
  if (user.must_change_password || user.onboarding_required) return false;
  switch (view) {
    case "overview":
      return canAccessOverview(user);
    case "crm":
      return canAccessCrm(user);
    case "aleads":
      return canAccessALeads(user);
    case "quotation":
      return canAccessQuotations(user);
    case "marketing":
      return canAccessMarketing(user);
    case "projects":
      return canAccessProjects(user);
    case "purchase_orders":
      return canAccessPurchaseOrders(user);
    case "store":
      return canAccessStore(user);
    case "manufacture":
      return canAccessManufacture(user);
    case "service":
      return canAccessService(user);
    case "challans":
      return canAccessDeliveryChallans(user);
    case "finance":
      return canAccessFinance(user);
    case "reports_hub":
      return canAccessReportsHub(user);
    case "staff_portal":
      return canAccessOwnExpenses(user) || isStaffPortalOnlyUser(user);
    case "people":
      return canAccessPeople(user);
    case "mail":
      return canAccessMail(user);
    case "connect":
      return canAccessConnect(user);
    case "approvals":
      return canAccessApprovals(user);
    case "tasks":
      return canAccessTasks(user);
    case "settings":
      return canAccessAdminWorkspace(user);
    case "personal_settings":
      return canAccessPersonalSettings(user);
    case "help":
      return canAccessPersonalSettings(user);
    default:
      return false;
  }
}

export function getDefaultAuthorizedView(user: PermissionSubject): NavigableAppView {
  if (!user) return "personal_settings";
  if (canAccessOverview(user)) return "overview";
  if (canAccessQuotations(user)) return "quotation";
  if (canAccessFinance(user)) return "finance";
  if (canAccessPurchaseOrders(user)) return "purchase_orders";
  if (canAccessAdminWorkspace(user)) return "settings";
  if (canAccessOwnExpenses(user) || isStaffPortalOnlyUser(user)) return "staff_portal";
  if (canAccessMail(user)) return "mail";
  if (canAccessConnect(user)) return "connect";
  return "personal_settings";
}

export function getAuthorizedModuleSummary(user: PermissionSubject): Array<{
  view: NavigableAppView;
  label: string;
  description: string;
}> {
  if (!user) return [];
  const mods: Array<{ view: NavigableAppView; label: string; description: string }> = [];
  if (canAccessOverview(user)) {
    mods.push({ view: "overview", label: "aDash", description: "Executive dashboard & analytics overview" });
  }
  if (canAccessQuotations(user)) {
    mods.push({ view: "quotation", label: "aQuote", description: "Quotations, Proforma & Tax Invoices" });
  }
  if (canAccessPurchaseOrders(user)) {
    mods.push({ view: "purchase_orders", label: "aPurchase", description: "Supplier Purchase Orders" });
  }
  if (canAccessFinance(user)) {
    mods.push({ view: "finance", label: "aFinance", description: "Orders, receivables, accounts & reports" });
  }
  if (canAccessReportsHub(user)) {
    mods.push({ view: "reports_hub", label: "aReports", description: "Registers, GST summary, P&L & Business Insights" });
  }
  if (canAccessDeliveryChallans(user)) {
    mods.push({ view: "challans", label: "Delivery Challans", description: "Material dispatch & acknowledgment challans" });
  }
  if (canAccessOwnExpenses(user) || isStaffPortalOnlyUser(user)) {
    mods.push({ view: "staff_portal", label: "aExpense", description: "Personal expenses & reimbursements" });
  }
  if (canAccessMail(user)) {
    mods.push({ view: "mail", label: "aMail", description: "Authorized company mailbox workspace" });
  }
  if (canAccessConnect(user)) {
    mods.push({ view: "connect", label: "aConnect", description: "Internal messaging, channels, calendar & report requests" });
  }
  if (canAccessAdminWorkspace(user)) {
    const mgmtNav = getManagementWorkspaceNav(user);
    mods.push({
      view: mgmtNav.integratedIntoView || "settings",
      label: mgmtNav.label,
      description: isCanonicalAdminSubject(user)
        ? "Full organizational administration & security settings"
        : "Authorized organizational management sections",
    });
  }
  if (canAccessPersonalSettings(user)) {
    mods.push({ view: "personal_settings", label: "aSettings", description: "Personal profile, security & preferences" });
  }
  return mods;
}
