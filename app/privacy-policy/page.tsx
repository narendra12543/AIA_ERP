import type { Metadata } from "next";
import Link from "next/link";
import PublicLegalShell from "../../components/PublicLegalShell";

export const metadata: Metadata = {
  title: "Privacy Policy | AVEN360 ERP",
  description:
    "Public Privacy Policy for AVEN360 ERP (Aven Industrial Automation), detailing organizational data processing, security controls, and Google API Services Limited Use compliance.",
  robots: { index: true, follow: true },
};

export default function PrivacyPolicyPage() {
  return (
    <PublicLegalShell
      activePage="privacy"
      title="Privacy Policy"
      subtitle="How AVEN360 ERP handles organizational account data, operational business records, and optional Google Workspace integrations including Google Contacts."
      lastUpdated="December 14, 2026"
    >
      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          1. Overview &amp; Data Controller
        </h2>
        <p>
          <strong>AVEN360</strong> (accessible at{" "}
          <span className="text-[#FFFFFF]">https://aven360.avenautomation.in</span>) is a private
          Enterprise Resource Planning (ERP) and internal business operations platform operated by{" "}
          <strong>Aven Industrial Automation</strong>, a brand of{" "}
          <strong>Spareconn Solutions Pvt. Ltd.</strong>, located at Office No-03, Near Akurdi
          Railway Station, Tal- Haveli, Dist Pune- 411035, Maharashtra, India.
        </p>
        <p>
          AVEN360 is restricted to authorized employees and designated personnel invited by an
          administrator. Public self-registration is disabled. This Privacy Policy describes how we
          access, use, store, protect, retain, and delete information—including data obtained through
          optional Google OAuth integrations.
        </p>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          2. Information Processed in AVEN360
        </h2>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            <strong className="text-[#FFFFFF]">Authorized Account &amp; Security Data:</strong>{" "}
            Work email address, full name, role/permissions, department, trusted-device identifiers,
            WebAuthn Passkey public-key credentials, TOTP multi-factor enrollment status, hashed
            authentication tokens, and security audit logs.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Enterprise Business Operations Data:</strong>{" "}
            Customer and vendor master records, quotations, Proforma Invoices, Tax Invoices,
            Purchase Orders, inventory, manufacturing/project tracking, finance ledgers, service
            tickets, and internal workspace messages created within AVEN360.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Google Contacts Data (Optional, User-Consented):</strong>{" "}
            When an authorized user explicitly connects their Google account inside{" "}
            <em>aSettings → Google Contacts</em>, AVEN360 accesses contact fields returned by the
            Google People API—specifically display names, email addresses, phone numbers,
            organization/company names, job titles, and contact resource metadata—along with the
            authenticated Google email address.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Google Calendar Data (Optional Administrative Integration):</strong>{" "}
            When an authorized organizer connects Google Calendar (
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              calendar.events
            </code>
            ), AVEN360 creates or updates calendar meeting events scheduled from the ERP Calendar
            &amp; Meetings module.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          3. Google Contacts Access, Sync &amp; Scope Controls
        </h2>
        <p>
          Google Contacts connectivity is entirely optional and disabled until an authenticated
          AVEN360 user initiates the OAuth consent flow:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            <strong className="text-[#FFFFFF]">Read-Only Default Access:</strong> By default,
            AVEN360 requests the read-only scope{" "}
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              https://www.googleapis.com/auth/contacts.readonly
            </code>{" "}
            (together with{" "}
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              openid email
            </code>
            ) to synchronize your Google Contacts into your private ERP Unified Contact Picker.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Optional Write Scope (Admin-Permitted Opt-In Only):</strong>{" "}
            The write scope{" "}
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              https://www.googleapis.com/auth/contacts
            </code>{" "}
            is never requested by default. It is requested only if your user role has explicit
            write permission and you intentionally opt in before authorizing Google access to save
            newly chosen ERP contacts back to Google.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Incremental Synchronization:</strong> After an initial
            paginated pull, AVEN360 uses Google&apos;s incremental{" "}
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              syncToken
            </code>{" "}
            mechanism to fetch only changed contacts (on manual sync or your chosen 15-, 30-, or
            60-minute interval), performing a fresh sync automatically if a sync token expires.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Private Ownership &amp; Non-Overwrite Guarantee:</strong>{" "}
            Synced Google Contacts are isolated to the connecting user (
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              is_private = true
            </code>
            ) and are never shared across other ERP employees unless an authorized user with explicit
            permission enables organization sharing. Syncing Google Contacts never overwrites or
            modifies existing ERP Customer or Vendor master records and never silently deletes
            contacts in your Google account.
          </li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          4. How We Use Google Contacts &amp; Workspace Data
        </h2>
        <p>Information accessed from Google Contacts is used strictly to:</p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            Provide instant recipient search and selection in AVEN360&apos;s Unified Contact Picker
            when drafting emails, sharing quotations or documents, assigning CRM/service contacts,
            or opening quick WhatsApp business conversations initiated by the user.
          </li>
          <li>
            Display contact names, phone numbers, email addresses, and organization details inside
            your authorized ERP session.
          </li>
        </ul>
        <p className="text-[#D4D4D4]">
          All Google-synced contacts are stored with{" "}
          <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
            marketing_opt_in = false
          </code>{" "}
          by default and are never treated as unsolicited marketing consent.
        </p>
      </section>

      <section className="space-y-2.5 rounded-xl border border-[#FFFFFF]/20 bg-[#181818]/80 p-4 sm:p-5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          5. Google API Services User Data Policy &amp; Limited Use Compliance
        </h2>
        <p>
          AVEN360&apos;s use and transfer to any other app of information received from Google APIs
          will adhere to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#FFFFFF] underline underline-offset-4 hover:text-[#D4D4D4]"
          >
            Google API Services User Data Policy
          </a>
          , including the <strong>Limited Use requirements</strong>.
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            We only use Google user data to provide and improve user-facing ERP contact and calendar
            features explicitly authorized by the user.
          </li>
          <li>
            We do <strong>not</strong> sell Google user data, use it for targeted advertising or
            data-brokering, or transfer it to third parties except as necessary to run our hosted
            infrastructure, enforce security, or comply with applicable law.
          </li>
          <li>
            We do <strong>not</strong> use Google Contacts or Calendar data to train generalized
            artificial intelligence or machine-learning models.
          </li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          6. Storage, Encryption &amp; Security Measures
        </h2>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            <strong className="text-[#FFFFFF]">Token Encryption at Rest:</strong> Google OAuth
            access tokens and refresh tokens are encrypted server-side using authenticated{" "}
            <strong className="text-[#FFFFFF]">AES-256-GCM</strong> encryption before being stored
            in our PostgreSQL database.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Transport &amp; Session Security:</strong> All
            browser and API communications run over HTTPS/TLS. Authentication state and OAuth
            CSRF verification tokens use server-validated,{" "}
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              HttpOnly
            </code>{" "}
            cookies bound to the authenticated user and strict origin allowlists.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Access Controls:</strong> Access to ERP data and
            connected integrations is governed by Passkey (WebAuthn), TOTP multi-factor
            authentication, trusted-device verification, role-based access control (RBAC), and
            immutable security audit logging.
          </li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          7. Data Retention, Consent Revocation &amp; Deletion
        </h2>
        <p>
          You remain in full control of your Google account connection and synced contact records:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            <strong className="text-[#FFFFFF]">In-App Disconnect &amp; Token Erasure:</strong> Opening{" "}
            <em>aSettings → Google Contacts</em> and selecting <strong>Disconnect</strong>{" "}
            immediately removes your stored encrypted access token, refresh token, and sync token
            from active use, sets the connection status to disconnected, stops all background
            synchronization, and marks synchronized Google contact cache entries as inactive/deleted
            so they are no longer accessible in the Unified Contact Picker.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Google Account Permission Revocation:</strong> You may
            revoke AVEN360&apos;s access at any time directly from your Google Account security settings
            at{" "}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#FFFFFF] underline underline-offset-4 hover:text-[#D4D4D4]"
            >
              https://myaccount.google.com/permissions
            </a>
            .
          </li>
          <li>
            <strong className="text-[#FFFFFF]">ERP Statutory Records:</strong> Disconnecting Google
            Contacts does not alter contacts inside your Google account and does not delete
            independent financial, quotation, tax invoice, or audit records that Aven Industrial
            Automation is required to retain for accounting and statutory compliance in India.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Manual Deletion Requests:</strong> To request
            permanent removal of synced contact cache rows or account profile data, contact our
            administrator using the details below.
          </li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          8. Contact Information
        </h2>
        <p className="text-[#D4D4D4]">
          If you have questions regarding this Privacy Policy, Google OAuth permissions, or data
          deletion requests, please contact:
        </p>
        <div className="rounded-lg border border-[#FFFFFF]/15 bg-[#121212] p-4 text-[13px] text-[#E5E5E5] space-y-1">
          <p className="font-semibold text-[#FFFFFF]">
            Aven Industrial Automation (Spareconn Solutions Pvt. Ltd.)
          </p>
          <p>Office No-03, Near Akurdi Railway Station, Tal- Haveli, Dist Pune- 411035, India</p>
          <p>
            Email:{" "}
            <a
              href="mailto:sales@avenautomation.in"
              className="text-[#FFFFFF] underline underline-offset-4"
            >
              sales@avenautomation.in
            </a>{" "}
            | Website: www.avenautomation.in
          </p>
        </div>
        <p className="text-[12.5px] text-[#A8A8A8] pt-1">
          Related document:{" "}
          <Link href="/terms-of-service" className="text-[#FFFFFF] underline underline-offset-4">
            Terms of Service
          </Link>
        </p>
      </section>
    </PublicLegalShell>
  );
}
