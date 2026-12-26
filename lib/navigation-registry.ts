import type { User } from "./types";
import type { EnterpriseFeatureFlags } from "./feature-flags";
import {
  canAccessALeads,
  canAccessDeliveryChallans,
  canAccessErpView,
  canAccessReportsHub,
  getManagementWorkspaceNav,
  hasPermission,
  isCanonicalAdminSubject,
  type NavigableAppView,
} from "./permissions";

export type WorkspaceGroupId =
  | "home"
  | "sales"
  | "operations"
  | "finance"
  | "people"
  | "communication"
  | "administration";

export interface NavRegistryItem {
  id: string;
  view: NavigableAppView;
  subTarget?: string;
  label: string;
  subtitle: string;
  group: WorkspaceGroupId;
  iconKey:
    | "home"
    | "crm"
    | "aleads"
    | "quote"
    | "marketing"
    | "projects"
    | "purchase"
    | "store"
    | "manufacture"
    | "service"
    | "challan"
    | "finance"
    | "expense"
    | "people"
    | "connect"
    | "mail"
    | "meetings"
    | "calendar"
    | "tasks"
    | "admin"
    | "approvals"
    | "reports"
    | "health"
    | "settings"
    | "help";
  testId?: string;
  showBadgeCount?: boolean;
}

export interface NavRegistryGroup {
  id: WorkspaceGroupId;
  label: string;
  iconKey: NavRegistryItem["iconKey"];
  items: NavRegistryItem[];
}

export const WORKSPACE_GROUPS_META: Array<{
  id: WorkspaceGroupId;
  label: string;
  iconKey: NavRegistryItem["iconKey"];
}> = [
  { id: "home", label: "Home", iconKey: "home" },
  { id: "sales", label: "Sales", iconKey: "quote" },
  { id: "operations", label: "Operations", iconKey: "purchase" },
  { id: "finance", label: "Finance", iconKey: "finance" },
  { id: "people", label: "People", iconKey: "people" },
  { id: "communication", label: "Communication", iconKey: "connect" },
  { id: "administration", label: "Administration", iconKey: "admin" },
];

export function resolveAuthorizedNavItems(
  user: User | null | undefined,
  flags?: Partial<EnterpriseFeatureFlags>
): NavRegistryItem[] {
  if (!user) return [];
  const items: NavRegistryItem[] = [];
  const enableConnect = flags?.aconnect !== false;
  const enableCalendar = flags?.acalendar !== false;
  const mgmtNav = getManagementWorkspaceNav(user);

  if (canAccessErpView(user, "overview")) {
    items.push({
      id: "adash",
      view: "overview",
      label: "aDash",
      subtitle: "Executive & role-based dashboard",
      group: "home",
      iconKey: "home",
      testId: "sidebar-overview-btn",
    });
  }

  if (canAccessErpView(user, "crm")) {
    items.push({
      id: "acrm",
      view: "crm",
      label: "aCRM",
      subtitle: "Leads, enquiries, pipeline & Customer 360",
      group: "sales",
      iconKey: "crm",
      testId: "sidebar-acrm-btn",
    });
  }

  if (flags?.aleads === true && canAccessALeads(user) && canAccessErpView(user, "aleads")) {
    items.push({
      id: "aleads",
      view: "aleads",
      label: "aLeads",
      subtitle: "Industrial business discovery, AVEN & EVORA leads",
      group: "sales",
      iconKey: "aleads",
      testId: "sidebar-aleads-btn",
    });
  }

  if (canAccessErpView(user, "quotation")) {
    items.push({
      id: "aquote",
      view: "quotation",
      label: "aQuote",
      subtitle: "Quotations, Proforma & Tax Invoices",
      group: "sales",
      iconKey: "quote",
      testId: "sidebar-aquote-btn",
    });
  }

  if (canAccessErpView(user, "marketing")) {
    items.push({
      id: "amarketing",
      view: "marketing",
      label: "aMarketing",
      subtitle: "Consented email & WhatsApp campaigns",
      group: "sales",
      iconKey: "marketing",
      testId: "sidebar-amarketing-btn",
    });
  }

  if (canAccessErpView(user, "projects")) {
    items.push({
      id: "aproject",
      view: "projects",
      label: "aProject",
      subtitle: "Order execution, milestones & drawings",
      group: "operations",
      iconKey: "projects",
      testId: "sidebar-aproject-btn",
    });
  }

  if (canAccessErpView(user, "purchase_orders")) {
    items.push({
      id: "apurchase",
      view: "purchase_orders",
      label: "aPurchase",
      subtitle: "RFQs, Purchase Orders, GRN & Vendor 360",
      group: "operations",
      iconKey: "purchase",
      testId: "sidebar-apurchase-btn",
    });
  }

  if (canAccessErpView(user, "store")) {
    items.push({
      id: "astore",
      view: "store",
      label: "aStore",
      subtitle: "Warehouses, stock ledger, receipts & issues",
      group: "operations",
      iconKey: "store",
      testId: "sidebar-astore-btn",
    });
  }

  if (canAccessErpView(user, "manufacture")) {
    items.push({
      id: "amanufacture",
      view: "manufacture",
      label: "aManufacture",
      subtitle: "BOM, MRP, work orders, QC & dispatch",
      group: "operations",
      iconKey: "manufacture",
      testId: "sidebar-amanufacture-btn",
    });
  }

  if (canAccessErpView(user, "service")) {
    items.push({
      id: "aservice",
      view: "service",
      label: "aService",
      subtitle: "Warranty, installed base, tickets & AMC",
      group: "operations",
      iconKey: "service",
      testId: "sidebar-aservice-btn",
    });
  }

  if (canAccessDeliveryChallans(user) && canAccessErpView(user, "challans")) {
    items.push({
      id: "achallans",
      view: "challans",
      label: "Delivery Challans",
      subtitle: "Dispatch, job work & site acknowledgments",
      group: "operations",
      iconKey: "challan",
      testId: "sidebar-challans-btn",
    });
  }

  if (canAccessErpView(user, "finance")) {
    items.push({
      id: "afinance",
      view: "finance",
      label: "aFinance",
      subtitle: "Orders, receivables, ledgers & accounting",
      group: "finance",
      iconKey: "finance",
      testId: "sidebar-afinance-btn",
    });
  }

  if (canAccessReportsHub(user) && canAccessErpView(user, "reports_hub")) {
    items.push({
      id: "areports",
      view: "reports_hub",
      label: "aReports",
      subtitle: "Business Insights, GST & accounting registers",
      group: "finance",
      iconKey: "reports",
      testId: "sidebar-areports-btn",
    });
  }

  if (canAccessErpView(user, "staff_portal")) {
    items.push({
      id: "aexpense",
      view: "staff_portal",
      label: "aExpense",
      subtitle: "Expense claims & employee reimbursements",
      group: "finance",
      iconKey: "expense",
      testId: "sidebar-aexpense-btn",
    });
  }

  if (canAccessErpView(user, "people")) {
    items.push({
      id: "apeople",
      view: "people",
      label: "aPeople",
      subtitle: "Directory, leave, assets & onboarding",
      group: "people",
      iconKey: "people",
      testId: "sidebar-apeople-btn",
    });
  }

  if (enableConnect && canAccessErpView(user, "connect")) {
    items.push({
      id: "aconnect",
      view: "connect",
      label: "aConnect",
      subtitle: "Team chats, channels & announcements",
      group: "communication",
      iconKey: "connect",
      testId: "sidebar-aconnect-btn",
    });
  }

  if (canAccessErpView(user, "mail")) {
    items.push({
      id: "amail",
      view: "mail",
      label: "aMail",
      subtitle: "Zoho multi-account inbox & drafts",
      group: "communication",
      iconKey: "mail",
      testId: "sidebar-amail-btn",
    });
  }

  if (enableConnect && enableCalendar && hasPermission(user, "calendar.view")) {
    items.push({
      id: "ameetings",
      view: "connect",
      subTarget: "meetings",
      label: "Meetings",
      subtitle: "Google Meet, instant calls & invites",
      group: "communication",
      iconKey: "meetings",
      testId: "sidebar-ameetings-btn",
    });
    items.push({
      id: "acalendar",
      view: "connect",
      subTarget: "calendar",
      label: "Calendar",
      subtitle: "Unified business & order planning calendar",
      group: "communication",
      iconKey: "calendar",
      testId: "sidebar-acalendar-btn",
    });
  }

  if (canAccessErpView(user, "tasks")) {
    items.push({
      id: "atasks",
      view: "tasks",
      label: "Shared Tasks",
      subtitle: "Assigned follow-ups, milestones & handovers",
      group: "communication",
      iconKey: "tasks",
      testId: "sidebar-atasks-btn",
    });
  }

  if (mgmtNav.canAccess && mgmtNav.showSidebarEntry) {
    items.push({
      id: "aadmin",
      view: "settings",
      label: mgmtNav.label,
      subtitle: "Users, roles, company profiles & policies",
      group: "administration",
      iconKey: "admin",
      testId: "sidebar-aadmin-btn",
    });
  }

  if (canAccessErpView(user, "approvals")) {
    items.push({
      id: "approvals",
      view: "approvals",
      label: "Approval Centre",
      subtitle: "Pending POs, claims, campaigns & security requests",
      group: "administration",
      iconKey: "approvals",
      testId: "sidebar-approvals-btn",
      showBadgeCount: true,
    });
  }

  if (hasPermission(user, "reports.view") || hasPermission(user, "reports.export")) {
    items.push({
      id: "mgmt_reports",
      view: "settings",
      subTarget: "reports",
      label: "Authorized Reports",
      subtitle: "Executive & operational analytics exports",
      group: "administration",
      iconKey: "reports",
    });
  }

  if (isCanonicalAdminSubject(user) || hasPermission(user, "security.manage")) {
    items.push({
      id: "sys_health",
      view: "settings",
      subTarget: "infra",
      label: "System Health & Governance",
      subtitle: "Database, jobs, DLP, storage & audit health",
      group: "administration",
      iconKey: "health",
    });
  }

  return items;
}

export function resolveAuthorizedNavGroups(
  user: User | null | undefined,
  flags?: Partial<EnterpriseFeatureFlags>
): NavRegistryGroup[] {
  const allItems = resolveAuthorizedNavItems(user, flags);
  return WORKSPACE_GROUPS_META.map((g) => ({
    ...g,
    items: allItems.filter((i) => i.group === g.id),
  })).filter((g) => g.items.length > 0);
}
