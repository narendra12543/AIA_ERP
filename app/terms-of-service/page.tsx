import type { Metadata } from "next";
import Link from "next/link";
import PublicLegalShell from "../../components/PublicLegalShell";

export const metadata: Metadata = {
  title: "Terms of Service | AVEN360 ERP",
  description:
    "Public Terms of Service for AVEN360 ERP operated by Aven Industrial Automation (Spareconn Solutions Pvt. Ltd.).",
  robots: { index: true, follow: true },
};

export default function TermsOfServicePage() {
  return (
    <PublicLegalShell
      activePage="terms"
      title="Terms of Service"
      subtitle="Terms governing authorized organizational access, security responsibilities, and optional Google Workspace integrations within AVEN360 ERP."
      lastUpdated="December 14, 2026"
    >
      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          1. Scope &amp; Authorized Access
        </h2>
        <p>
          <strong>AVEN360</strong> (<span className="text-[#FFFFFF]">https://aven360.avenautomation.in</span>)
          is a proprietary Enterprise Resource Planning (ERP) and internal operations platform
          operated by <strong>Aven Industrial Automation</strong>, a brand of{" "}
          <strong>Spareconn Solutions Pvt. Ltd.</strong> (&ldquo;Company&rdquo;, &ldquo;we&rdquo;,
          or &ldquo;us&rdquo;).
        </p>
        <p>
          Access to AVEN360 is strictly restricted to employees, officers, and explicitly authorized
          representatives provisioned by a Company administrator. Public account registration is not
          permitted. By signing in or using AVEN360, you agree to comply with these Terms of
          Service and applicable organizational security policies.
        </p>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          2. Account Security &amp; Acceptable Use
        </h2>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            <strong className="text-[#FFFFFF]">Credential &amp; Device Protection:</strong> You
            are responsible for safeguarding your Passkeys, authenticator TOTP codes, recovery
            codes, passwords, and approved devices. Do not share credentials or bypass multi-factor
            authentication, trusted-device approvals, or role-based access controls.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Authorized Business Purpose:</strong> All ERP
            modules—including quotations, purchase orders, invoicing, inventory, manufacturing,
            projects, CRM, service tracking, and internal messaging—may only be used for legitimate
            business operations of Aven Industrial Automation.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Prohibited Conduct:</strong> Unauthorized extraction,
            automated scraping, bulk redistribution of protected commercial or customer records,
            security probing, or sending unsolicited spam communications is strictly prohibited.
          </li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          3. Optional Google Contacts &amp; Google Calendar Integrations
        </h2>
        <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D4]">
          <li>
            <strong className="text-[#FFFFFF]">Voluntary Consent:</strong> Authorized users may
            optionally link a Google account inside <em>aSettings → Google Contacts</em> (and
            authorized organizers may link Google Calendar for meetings). By initiating OAuth
            authorization, you represent that you have authority to connect that Google account
            for business productivity inside AVEN360.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Read-Only Default &amp; Controlled Sharing:</strong>{" "}
            Google Contacts synchronization defaults to read-only access (
            <code className="px-1.5 py-0.5 rounded bg-[#1E1E1E] text-[#FFFFFF] text-[12px]">
              contacts.readonly
            </code>
            ) and keeps synced entries private to your user account unless shared intentionally by a
            user holding explicit organization sharing permission. Synced Google Contacts do not
            confer marketing opt-in consent.
          </li>
          <li>
            <strong className="text-[#FFFFFF]">Revocation:</strong> You may disconnect your Google
            account anytime in <em>aSettings → Google Contacts</em> or via Google Account Permissions,
            which stops further synchronization and removes synced cache visibility from the ERP.
          </li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          4. Intellectual Property &amp; Business Records
        </h2>
        <p className="text-[#D4D4D4]">
          The AVEN360 software, user interface, trademarks, technical specifications, pricing
          schedules, quotations, financial documents, and ERP database records remain the exclusive
          property of Spareconn Solutions Pvt. Ltd. / Aven Industrial Automation. Business records
          created during employment remain subject to corporate retention, audit, and confidentiality
          obligations.
        </p>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          5. Privacy &amp; Third-Party Services
        </h2>
        <p className="text-[#D4D4D4]">
          Our collection, storage, protection, and handling of account data and Google API user data
          are governed by the{" "}
          <Link href="/privacy-policy" className="text-[#FFFFFF] underline underline-offset-4">
            AVEN360 Privacy Policy
          </Link>
          . Optional third-party integrations remain subject to their respective service availability
          and API terms.
        </p>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          6. Availability, Modifications &amp; Termination
        </h2>
        <p className="text-[#D4D4D4]">
          Aven Industrial Automation may update platform features, enforce security upgrades, suspend
          compromised sessions or devices, or revoke access upon role change or offboarding without
          prior notice. While we aim for continuous operational availability, scheduled maintenance
          or upstream cloud/network interruptions may occasionally occur.
        </p>
      </section>

      <section className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-semibold text-[#FFFFFF]">
          7. Governing Law &amp; Contact
        </h2>
        <p className="text-[#D4D4D4]">
          These Terms of Service are governed by the laws of India, with jurisdiction in Pune,
          Maharashtra. For administrative inquiries or support regarding AVEN360 access, contact:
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
      </section>
    </PublicLegalShell>
  );
}
