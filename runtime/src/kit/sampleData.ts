/** Sample data for faux scenes. Never real names, emails, tokens or addresses. */
export const SAMPLE_USERS = [
  { name: "Ada Example", email: "ada@example.com", role: "Owner" },
  { name: "Ben Sample", email: "ben@example.com", role: "Editor" },
  { name: "Cleo Demo", email: "cleo@example.com", role: "Viewer" },
  { name: "Dev Placeholder", email: "dev@example.com", role: "Editor" },
];

export const SAMPLE_ROWS = [
  { id: "1001", label: "Quarterly report", status: "Done", amount: "$1,200.00" },
  { id: "1002", label: "Design review", status: "In progress", amount: "$480.00" },
  { id: "1003", label: "Launch checklist", status: "Queued", amount: "$0.00" },
  { id: "1004", label: "Customer survey", status: "Done", amount: "$320.50" },
];

export const SAMPLE_URL = "app.example.com";

// ------------------------------------------------------------------ data sets for tables
// Each set has at least 14 rows with mixed lengths, statuses and dates, so a table looks like a real product's and not like
// a slide. Names are invented: no real person, company, address or key. The rows are the same on every render.

export type SampleKind = "packages" | "repos" | "projects" | "tickets" | "invoices" | "deployments" | "users" | "events";

export interface SampleSet {
  columns: string[];
  rows: string[][];
}

export const DATASETS: Record<SampleKind, SampleSet> = {
  packages: {
    columns: ["Package", "Version", "Downloads", "Status", "Updated"],
    rows: [
      ["@acme/ui-kit", "3.12.1", "1.2M", "Published", "Dec 12"],
      ["acme-cli", "2.4.0", "480K", "Published", "Dec 9"],
      ["@acme/auth", "1.9.3", "310K", "Published", "Dec 3"],
      ["schema-lint", "0.8.2", "92K", "Beta", "Nov 28"],
      ["@acme/charts", "4.0.0-rc.2", "27K", "Release candidate", "Nov 21"],
      ["tiny-queue", "1.1.0", "1.8M", "Published", "Nov 14"],
      ["@acme/icons", "5.3.7", "2.4M", "Published", "Nov 11"],
      ["env-guard", "0.3.1", "6.4K", "Deprecated", "Oct 30"],
      ["@acme/forms", "2.0.5", "145K", "Published", "Oct 22"],
      ["log-shipper", "1.6.2", "73K", "Published", "Oct 19"],
      ["@acme/theme", "0.12.0", "58K", "Beta", "Oct 8"],
      ["retry-fetch", "3.0.1", "910K", "Published", "Sep 27"],
      ["pg-migrate-lite", "0.5.4", "12K", "Unlisted", "Sep 15"],
      ["@acme/testing", "1.2.8", "204K", "Published", "Sep 2"]
    ]
  },
  repos: {
    columns: ["Repository", "Language", "Stars", "Open PRs", "Last push"],
    rows: [
      ["acme/console", "TypeScript", "1,284", "6", "2 hours ago"],
      ["acme/billing-service", "Go", "312", "3", "yesterday"],
      ["acme/docs", "MDX", "96", "1", "3 days ago"],
      ["acme/mobile-app", "Kotlin", "744", "9", "5 hours ago"],
      ["acme/infra", "HCL", "58", "0", "last week"],
      ["acme/search-indexer", "Rust", "421", "2", "4 days ago"],
      ["acme/design-tokens", "JSON", "203", "0", "2 weeks ago"],
      ["acme/notifications", "Python", "167", "4", "yesterday"],
      ["acme/edge-proxy", "C++", "889", "5", "6 hours ago"],
      ["acme/data-pipeline", "Scala", "132", "2", "9 days ago"],
      ["acme/status-page", "Svelte", "77", "0", "3 weeks ago"],
      ["acme/sdk-js", "TypeScript", "1,905", "7", "today"],
      ["acme/sdk-python", "Python", "1,120", "3", "2 days ago"],
      ["acme/onboarding", "Ruby", "41", "1", "a month ago"]
    ]
  },
  projects: {
    columns: ["Project", "Owner", "Environments", "Status", "Last deploy"],
    rows: [
      ["checkout-web", "Growth", "3", "Healthy", "12 minutes ago"],
      ["billing-service", "Platform", "4", "Healthy", "2 hours ago"],
      ["search-indexer", "Data", "2", "Degraded", "yesterday"],
      ["notifications", "Platform", "3", "Healthy", "4 hours ago"],
      ["admin-console", "Internal tools", "2", "Healthy", "3 days ago"],
      ["mobile-gateway", "Mobile", "5", "Healthy", "35 minutes ago"],
      ["reporting", "Data", "2", "Paused", "2 weeks ago"],
      ["identity", "Security", "4", "Healthy", "1 hour ago"],
      ["marketing-site", "Growth", "2", "Healthy", "6 days ago"],
      ["inventory-sync", "Supply", "3", "Failing", "8 minutes ago"],
      ["partner-api", "Platform", "3", "Healthy", "yesterday"],
      ["email-renderer", "Growth", "1", "Healthy", "5 days ago"],
      ["feature-flags", "Platform", "4", "Healthy", "7 hours ago"],
      ["audit-log", "Security", "2", "Healthy", "3 hours ago"]
    ]
  },
  tickets: {
    columns: ["Ticket", "Title", "Assignee", "Priority", "Status"],
    rows: [
      ["ACM-1042", "Checkout button disabled after coupon", "Ada Example", "High", "In progress"],
      ["ACM-1041", "Export to CSV drops the last row", "Ben Sample", "Medium", "In review"],
      ["ACM-1039", "Dark mode contrast on tables", "Cleo Demo", "Low", "To do"],
      ["ACM-1037", "Webhook retries run twice", "Dev Placeholder", "High", "In progress"],
      ["ACM-1034", "Slow search on large workspaces", "Eli Mockup", "High", "Blocked"],
      ["ACM-1030", "Add keyboard shortcut help", "Fay Testcase", "Low", "Done"],
      ["ACM-1029", "Invite email lands in spam", "Gus Fixture", "Medium", "To do"],
      ["ACM-1026", "Timezone shown wrong in reports", "Ada Example", "Medium", "In review"],
      ["ACM-1024", "Upgrade the build image", "Hana Sandbox", "Low", "Done"],
      ["ACM-1021", "Rate limit message is unclear", "Ben Sample", "Low", "In progress"],
      ["ACM-1019", "Permissions page loads twice", "Ivo Stub", "Medium", "To do"],
      ["ACM-1015", "Audit log misses API key events", "Cleo Demo", "High", "In review"],
      ["ACM-1012", "Archive old projects automatically", "Jun Example", "Low", "To do"],
      ["ACM-1008", "Mobile menu overlaps the logo", "Fay Testcase", "Medium", "Done"]
    ]
  },
  invoices: {
    columns: ["Invoice", "Customer", "Amount", "Status", "Due"],
    rows: [
      ["INV-2048", "Northwind Demo Ltd", "$4,200.00", "Paid", "Dec 1"],
      ["INV-2047", "Globex Sample", "$1,180.50", "Open", "Dec 20"],
      ["INV-2046", "Initech Example", "$320.00", "Paid", "Nov 30"],
      ["INV-2045", "Umbrella Test Co", "$9,750.00", "Overdue", "Nov 15"],
      ["INV-2044", "Hooli Placeholder", "$612.25", "Paid", "Nov 12"],
      ["INV-2043", "Stark Mockup", "$2,400.00", "Open", "Dec 28"],
      ["INV-2042", "Wayne Fixture", "$78.90", "Paid", "Nov 9"],
      ["INV-2041", "Acme Sandbox", "$15,300.00", "Draft", "Jan 5"],
      ["INV-2040", "Soylent Demo", "$540.00", "Paid", "Nov 2"],
      ["INV-2039", "Vandelay Sample", "$1,999.99", "Open", "Dec 22"],
      ["INV-2038", "Pied Piper Test", "$3,075.00", "Paid", "Oct 29"],
      ["INV-2037", "Cyberdyne Example", "$860.40", "Overdue", "Oct 20"],
      ["INV-2036", "Oscorp Placeholder", "$12,480.00", "Paid", "Oct 14"],
      ["INV-2035", "Massive Mockup", "$205.00", "Paid", "Oct 3"]
    ]
  },
  deployments: {
    columns: ["Deployment", "Branch", "Commit", "Status", "Duration"],
    rows: [
      ["#1842", "main", "a3f9c21", "Succeeded", "2m 14s"],
      ["#1841", "feature/coupon-fix", "7be10d4", "Succeeded", "2m 31s"],
      ["#1840", "main", "c91a77e", "Failed", "1m 02s"],
      ["#1839", "release/4.2", "5d2e8b0", "Succeeded", "3m 48s"],
      ["#1838", "feature/new-nav", "e04b6a9", "Cancelled", "0m 41s"],
      ["#1837", "main", "19ac3f5", "Succeeded", "2m 09s"],
      ["#1836", "hotfix/csv-export", "f7d2c84", "Succeeded", "1m 55s"],
      ["#1835", "main", "08be5e1", "Succeeded", "2m 22s"],
      ["#1834", "feature/sso", "b6c40d7", "Running", "1m 17s"],
      ["#1833", "main", "3a91e2c", "Succeeded", "2m 05s"],
      ["#1832", "release/4.2", "d8f50b3", "Failed", "4m 12s"],
      ["#1831", "feature/search-v2", "62e7a19", "Succeeded", "3m 01s"],
      ["#1830", "main", "9c4d1f8", "Succeeded", "2m 18s"],
      ["#1829", "hotfix/login-loop", "41b8e66", "Succeeded", "1m 49s"]
    ]
  },
  users: {
    columns: ["Name", "Email", "Role", "Last active", "Status"],
    rows: [
      ["Ada Example", "ada@example.com", "Owner", "Today", "Active"],
      ["Ben Sample", "ben@example.com", "Editor", "Today", "Active"],
      ["Cleo Demo", "cleo@example.com", "Viewer", "Yesterday", "Active"],
      ["Dev Placeholder", "dev@example.com", "Editor", "3 days ago", "Active"],
      ["Eli Mockup", "eli@example.com", "Admin", "Today", "Active"],
      ["Fay Testcase", "fay@example.com", "Viewer", "Last week", "Invited"],
      ["Gus Fixture", "gus@example.com", "Editor", "2 weeks ago", "Active"],
      ["Hana Sandbox", "hana@example.com", "Viewer", "Today", "Active"],
      ["Ivo Stub", "ivo@example.com", "Editor", "Yesterday", "Suspended"],
      ["Jun Example", "jun@example.com", "Admin", "4 days ago", "Active"],
      ["Kai Sample", "kai@example.com", "Viewer", "A month ago", "Invited"],
      ["Lia Demo", "lia@example.com", "Editor", "Today", "Active"],
      ["Moe Placeholder", "moe@example.com", "Viewer", "5 days ago", "Active"],
      ["Nia Mockup", "nia@example.com", "Editor", "Yesterday", "Active"]
    ]
  },
  events: {
    columns: ["Event", "Source", "Actor", "Result", "Time"],
    rows: [
      ["project.created", "Web", "Ada Example", "Success", "09:14"],
      ["member.invited", "Web", "Eli Mockup", "Success", "09:02"],
      ["deploy.started", "CI", "build-bot", "Success", "08:47"],
      ["token.rotated", "API", "Jun Example", "Success", "08:31"],
      ["login.failed", "Web", "unknown", "Blocked", "08:12"],
      ["export.requested", "Web", "Ben Sample", "Queued", "07:58"],
      ["webhook.delivered", "System", "billing-service", "Success", "07:40"],
      ["role.changed", "Web", "Eli Mockup", "Success", "07:22"],
      ["deploy.failed", "CI", "build-bot", "Error", "07:05"],
      ["domain.verified", "API", "Cleo Demo", "Success", "06:51"],
      ["backup.completed", "System", "scheduler", "Success", "06:00"],
      ["login.succeeded", "Web", "Hana Sandbox", "Success", "05:44"],
      ["limit.reached", "System", "search-indexer", "Warning", "05:20"],
      ["project.archived", "Web", "Dev Placeholder", "Success", "04:36"]
    ]
  }
};

/**
 * `count` rows of a data set, starting at row `offset` (0-based) and wrapping round at the end. The same call gives the
 * same rows every time, so a scene looks the same in every frame.
 */
export function sampleRows(kind: SampleKind, count: number, offset = 0): string[][] {
  const { rows } = DATASETS[kind];
  const n = Math.max(0, Math.floor(count));
  return Array.from({ length: n }, (_, i) => [...(rows[(Math.max(0, Math.floor(offset)) + i) % rows.length] as string[])]);
}

/** The column names of a data set. */
export function sampleColumns(kind: SampleKind): string[] {
  return [...DATASETS[kind].columns];
}
