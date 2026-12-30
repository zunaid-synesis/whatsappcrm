import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDir = join(process.cwd(), "supabase", "migrations");

const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));

const tablesWithoutDomainData = new Set([
  "profiles",
  "account_invitations",
  "account_roles",
  "data_sources",
  "activity_fields",
  "lead_source_ids",
  "activity_events",
  "lead_activity",
  "lead_stage_reasons",
  "phone_connections",
  "task_types",
  "tasks",
  "call_scripts",
  "qa_criteria",
  "call_reviews",
  "saved_filters",
  "my_day",
  "email_suppressions",
  "email_campaigns",
  "email_campaign_recipients",
  "leaderboard_targets",
  "leaderboard_incentives",
  "app_users",
  "app_user_events",
  "email_templates",
  // Email automations (113): settings like a campaign; a new personal account has none.
  "email_automations",
  "member_presence",
  "pending_message_statuses",
  // Cosmetic only (name, logo, colors): fine to drop with an empty
  // personal account when its owner joins a team.
  "account_branding",
  // Settings only (softphone link, PBX URL): no customer data.
  "account_calling",
  // Calendar meetings (Sprint 6). A brand-new personal account has none:
  // they come from a booking page, which belongs to the person and
  // follows them into the team, so joining loses nothing in practice.
  "meetings",
  // Log of messages sent about those meetings; follows the meeting.
  "meeting_notices",
  // Leads (Sprint 10). A brand-new personal account has none to move.
  // Duplicate suggestions and the merge log (093) are derived from the
  // records; a fresh personal account has none, and a rescan rebuilds them.
  "duplicate_suggestions",
  "merge_log",
  "lead_stages",
  "leads",
  "lead_events",
  "lead_source_accounts",
  "lead_sources",
  // Call log (Sprint 12): none in a brand-new personal account.
  "calls",
  // Email (Sprint 14): settings and sent/received emails; a brand-new
  // personal account has none.
  "email_config",
  "emails",
]);

function accountScopedTables(): Set<string> {
  const tables = new Set<string>();
  const accountForeignKey = /\baccount_id\s+uuid\b[^,;]*references\s+(?:public\.)?accounts\s*\(\s*id\s*\)/i;
  const tableName = /(?:create\s+table(?:\s+if\s+not\s+exists)?|alter\s+table)\s+(?:public\.)?(\w+)/i;
  for (const { sql } of migrations) {
    for (const statement of sql.split(";")) {
      if (!accountForeignKey.test(statement)) continue;
      const match = statement.match(tableName);
      if (match) tables.add(match[1].toLowerCase());
    }
  }
  return tables;
}

function latestFunctionBody(functionName: string): string {
  const header = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${functionName}\\s*\\(`, "i");
  const latest = migrations.filter(({ sql }) => header.test(sql)).at(-1);
  if (!latest) throw new Error(`${functionName} is not defined in any migration`);
  const start = latest.sql.search(header);
  const bodyStart = latest.sql.indexOf("$$", start);
  const bodyEnd = latest.sql.indexOf("$$", bodyStart + 2);
  return latest.sql.slice(bodyStart + 2, bodyEnd);
}

describe("redeem_invitation migration", () => {
  const body = latestFunctionBody("redeem_invitation");

  it("finds the account-scoped tables it is meant to guard", () => {
    const tables = accountScopedTables();
    expect(tables).toContain("contacts");
    expect(tables).toContain("api_keys");
    expect(tables).toContain("quick_replies");
  });

  it("checks every account-scoped table for data before deleting the old account", () => {
    const missing = [...accountScopedTables()]
      .filter((table) => !tablesWithoutDomainData.has(table))
      .filter((table) => !new RegExp(`from\\s+${table}\\s+where\\s+account_id\\s*=\\s*v_old_account_id`, "i").test(body));
    expect(missing).toEqual([]);
  });

  it("refuses when the old account has other members", () => {
    expect(body).toMatch(/from\s+profiles\s+where\s+account_id\s*=\s*v_old_account_id\s+and\s+user_id\s*<>\s*v_caller_id/i);
  });
});

describe("member RPC migrations", () => {
  it.each(["set_member_role", "remove_account_member", "transfer_account_ownership"])(
    "%s locks the caller and target profiles in user_id order",
    (functionName) => {
      expect(latestFunctionBody(functionName)).toMatch(
        /from\s+profiles\s+where\s+user_id\s+in\s*\(\s*auth\.uid\(\),\s*p_\w+\s*\)\s+order\s+by\s+user_id\s+for\s+update/i,
      );
    },
  );
});
