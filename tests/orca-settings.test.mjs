import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { syncOrcaSettings } from "../scripts/orca-sync.mjs";

const createFixture = (
  initialSettings,
  { prompts = {}, lockPid = null, environments = null } = {},
) => {
  const root = mkdtempSync(join(tmpdir(), "orca-settings-test-"));
  const homeDir = join(root, "home");
  const dataDir = join(root, "orca");
  const profileDir = join(dataDir, "profiles", "local-default");
  const promptsDir = join(homeDir, ".agents", "prompts");
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(promptsDir, { recursive: true });

  for (const [name, content] of Object.entries(prompts)) {
    writeFileSync(join(promptsDir, name), content);
  }
  if (lockPid !== null) {
    writeFileSync(join(dataDir, "orcad.lock"), JSON.stringify({ pid: lockPid }));
  }

  if (environments !== null) {
    writeFileSync(join(dataDir, "orca-environments.json"), JSON.stringify({ environments }));
  }

  const dbPath = join(profileDir, "profile-state.db");
  const payload = JSON.stringify(initialSettings);
  const hash = createHash("sha256").update(payload, "utf8").digest("hex");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE profile_state_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
    CREATE TABLE profile_state_documents (
      domain TEXT PRIMARY KEY NOT NULL,
      payload TEXT NOT NULL,
      domain_version INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      content_hash TEXT NOT NULL
    );
  `);
  db.prepare("INSERT INTO profile_state_meta (key, value) VALUES (?, ?)").run("revision", "10");
  db.prepare(
    "INSERT INTO profile_state_documents (domain, payload, domain_version, revision, updated_at, content_hash) VALUES (?, ?, 1, 10, 1000, ?)",
  ).run("settings", payload, hash);
  db.close();

  return { root, homeDir, dataDir, promptsDir, dbPath };
};

test("merges managed settings, clears empty maps, derives quick commands and preserves host state", () => {
  const fixture = createFixture(
    {
      agentPermissionOverrides: { antigravity: "full-access", customAgent: "own" },
      experimentalWorktreeCardV2: true,
      nativeChatProviders: { claude: true },
      notifications: { customSoundId: "system", terminalBell: false },
      telemetry: { installId: "keep-me", optedIn: false },
    },
    {
      environments: [{ id: "mercury-id", name: "Mercury" }],
      prompts: {
        "catch-me-up.md": "# Catch Me Up\nBody\n",
        "clean-up-orca-git.md": "# Clean Up Git, Orca & System\nBody\n",
      },
    },
  );
  try {
    // The template omits Orca defaults, so add the empty maps that exercise clearing.
    const template = new URL("../home/.chezmoitemplates/orca-settings.json", import.meta.url);
    const settingsPath = join(fixture.root, "orca-settings.json");
    writeFileSync(
      settingsPath,
      JSON.stringify({
        ...JSON.parse(readFileSync(template, "utf8")),
        agentPermissionOverrides: {},
        nativeChatProviders: {},
      }),
    );
    const first = syncOrcaSettings({
      homeDir: fixture.homeDir,
      dataDir: fixture.dataDir,
      promptsDir: fixture.promptsDir,
      settingsPath,
      now: () => 2000,
    });
    assert.equal(first.status, "updated");
    assert.ok(first.changedKeys.includes("experimentalWorktreeCardV2"));
    assert.ok(first.changedKeys.includes("terminalQuickCommands"));

    const db = new DatabaseSync(fixture.dbPath, { readOnly: true });
    const row = db
      .prepare(
        "SELECT payload, revision, updated_at, content_hash FROM profile_state_documents WHERE domain = ?",
      )
      .get("settings");
    const meta = db.prepare("SELECT value FROM profile_state_meta WHERE key = ?").get("revision");
    db.close();

    assert.equal(row.revision, 11);
    assert.equal(meta.value, "11");
    assert.equal(row.updated_at, 2000);
    assert.equal(row.content_hash, createHash("sha256").update(row.payload, "utf8").digest("hex"));

    const saved = JSON.parse(row.payload);
    assert.equal(saved.agentPermissionDefault, "own");
    assert.equal(saved.experimentalWorktreeCardV2, false);
    assert.equal(saved.floatingTerminalEnabled, true);
    assert.equal(saved.telemetry.installId, "keep-me");
    assert.deepEqual(saved.agentPermissionOverrides, {});
    assert.deepEqual(saved.nativeChatProviders, {});
    assert.deepEqual(saved.notifications, {
      customSoundId: "system",
      dockUnreadBadge: true,
      terminalBell: true,
    });
    assert.equal(
      saved.workspaceDir,
      join(fixture.homeDir, ".local", "share", "orca", "workspaces"),
    );
    assert.deepEqual(
      saved.terminalQuickCommands.map((item) => item.label),
      ["Catch Me Up", "Clean Up Git, Orca & System"],
    );

    assert.equal(saved.defaultWorktreeHostId, "runtime:mercury-id");

    const second = syncOrcaSettings({
      homeDir: fixture.homeDir,
      dataDir: fixture.dataDir,
      promptsDir: fixture.promptsDir,
      settingsPath,
    });
    assert.equal(second.status, "unchanged");
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("fails without writing when a prompt has no title", () => {
  for (const content of ["", "Body\n", "# \nBody\n"]) {
    const fixture = createFixture({}, { prompts: { "untitled.md": content } });
    try {
      assert.throws(
        () =>
          syncOrcaSettings({
            homeDir: fixture.homeDir,
            dataDir: fixture.dataDir,
            promptsDir: fixture.promptsDir,
          }),
        /untitled\.md has no "# Title" line/,
      );
      const db = new DatabaseSync(fixture.dbPath, { readOnly: true });
      const row = db.prepare("SELECT revision FROM profile_state_documents").get();
      db.close();
      assert.equal(row.revision, 10);
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  }
});

test("skips writing while Orca lock holds a live process", () => {
  const fixture = createFixture({ experimentalWorktreeCardV2: true }, { lockPid: process.pid });
  try {
    const result = syncOrcaSettings({
      homeDir: fixture.homeDir,
      dataDir: fixture.dataDir,
      promptsDir: fixture.promptsDir,
    });
    assert.equal(result.status, "running");
    assert.ok(result.changedKeys.includes("experimentalWorktreeCardV2"));

    const db = new DatabaseSync(fixture.dbPath, { readOnly: true });
    const row = db
      .prepare("SELECT payload, revision FROM profile_state_documents WHERE domain = ?")
      .get("settings");
    db.close();
    assert.equal(row.revision, 10);
    assert.equal(JSON.parse(row.payload).experimentalWorktreeCardV2, true);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});
