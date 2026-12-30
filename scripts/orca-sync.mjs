#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const deepEqual = (a, b) => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return (
      keysA.length === keysB.length &&
      keysA.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]))
    );
  }
  return false;
};

const deepMerge = (base, patch) => {
  const result = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    // Empty object patches clear stale per-agent maps instead of preserving old entries.
    result[key] =
      isPlainObject(value) && Object.keys(value).length > 0 && isPlainObject(result[key])
        ? deepMerge(result[key], value)
        : structuredClone(value);
  }
  return result;
};

const resolveDataDir = (homeDir) => {
  if (process.env.ORCA_USER_DATA_PATH) return process.env.ORCA_USER_DATA_PATH;
  if (process.platform === "darwin") {
    return join(homeDir, "Library", "Application Support", "orca");
  }
  return join(homeDir, ".orca");
};

const defaultSettingsPath = fileURLToPath(
  new URL("../home/.chezmoitemplates/orca-settings.json", import.meta.url),
);

const loadQuickCommands = (promptsDir) => {
  if (!existsSync(promptsDir)) return null;
  const commands = [];
  for (const entry of readdirSync(promptsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const id = basename(entry.name, ".md");
    const firstLine = readFileSync(join(promptsDir, entry.name), "utf8").split(/\r?\n/, 1)[0] ?? "";
    const label = firstLine.startsWith("# ") ? firstLine.slice(2).trim() : "";
    if (!label) throw new Error(`Prompt ${entry.name} has no "# Title" line`);
    commands.push({
      id,
      label,
      scope: { type: "global" },
      action: "terminal-command",
      command: `orca-ask ${id} && exit`,
      appendEnter: true,
    });
  }
  commands.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return commands;
};

// Only computers paired with Mercury have it here, so Mercury itself stays on Automatic.
const findMercury = (dataDir) => {
  const path = join(dataDir, "orca-environments.json");
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")).environments.find(({ name }) => name === "Mercury");
};

const isOrcaRunning = (dataDir) => {
  const lockPath = join(dataDir, "orcad.lock");
  if (!existsSync(lockPath)) return false;
  try {
    const lock = JSON.parse(readFileSync(lockPath, "utf8"));
    if (!Number.isInteger(lock?.pid) || lock.pid <= 0) return false;
    process.kill(lock.pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

export const buildDesiredSettings = ({
  homeDir = homedir(),
  dataDir = resolveDataDir(homeDir),
  promptsDir = join(homeDir, ".agents", "prompts"),
  settingsPath = defaultSettingsPath,
} = {}) => {
  const desired = JSON.parse(readFileSync(settingsPath, "utf8"));
  desired.workspaceDir = join(homeDir, ".local", "share", "orca", "workspaces");
  const quickCommands = loadQuickCommands(promptsDir);
  if (quickCommands !== null) {
    desired.terminalQuickCommands = quickCommands;
  }
  const mercury = findMercury(dataDir);
  if (mercury) desired.defaultWorktreeHostId = `runtime:${mercury.id}`;
  return desired;
};

export const syncOrcaSettings = ({
  homeDir = homedir(),
  dataDir = resolveDataDir(homeDir),
  promptsDir = join(homeDir, ".agents", "prompts"),
  settingsPath = defaultSettingsPath,
  now = Date.now,
} = {}) => {
  const dbPath = join(dataDir, "profiles", "local-default", "profile-state.db");
  if (!existsSync(dbPath)) return { status: "missing", changedKeys: [] };

  const desired = buildDesiredSettings({ homeDir, dataDir, promptsDir, settingsPath });

  const readDb = new DatabaseSync(dbPath, { readOnly: true });
  let row;
  try {
    row = readDb
      .prepare("SELECT payload FROM profile_state_documents WHERE domain = ?")
      .get("settings");
  } finally {
    readDb.close();
  }
  if (!row) return { status: "missing", changedKeys: [] };

  const existing = JSON.parse(row.payload);
  const merged = deepMerge(existing, desired);
  const changedKeys = Object.keys(desired)
    .filter((key) => !deepEqual(existing[key], merged[key]))
    .sort();

  if (changedKeys.length === 0) return { status: "unchanged", changedKeys: [] };
  if (isOrcaRunning(dataDir)) return { status: "running", changedKeys };

  const writeDb = new DatabaseSync(dbPath);
  try {
    writeDb.exec("BEGIN IMMEDIATE");
    const current = writeDb
      .prepare("SELECT payload, revision FROM profile_state_documents WHERE domain = ?")
      .get("settings");
    const meta = writeDb
      .prepare("SELECT value FROM profile_state_meta WHERE key = ?")
      .get("revision");
    const latestMerged = deepMerge(JSON.parse(current.payload), desired);
    const payload = JSON.stringify(latestMerged);
    const contentHash = createHash("sha256").update(payload, "utf8").digest("hex");
    const nextRevision = Math.max(Number(meta?.value ?? 0), Number(current.revision ?? 0)) + 1;
    const updatedAt = now();

    writeDb
      .prepare(
        "UPDATE profile_state_documents SET payload = ?, revision = ?, updated_at = ?, content_hash = ? WHERE domain = ?",
      )
      .run(payload, nextRevision, updatedAt, contentHash, "settings");
    writeDb
      .prepare(
        "INSERT INTO profile_state_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run("revision", String(nextRevision));
    writeDb.exec("COMMIT");
    writeDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch (error) {
    try {
      writeDb.exec("ROLLBACK");
    } catch {
      // Ignore rollback errors if no transaction is active.
    }
    throw error;
  } finally {
    writeDb.close();
  }

  return { status: "updated", changedKeys };
};

const isDirectExecution = () => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isDirectExecution()) {
  const result = syncOrcaSettings();
  if (result.status === "updated") {
    console.log(
      `Synced ${result.changedKeys.length} Orca setting(s): ${result.changedKeys.join(", ")}.`,
    );
  } else if (result.status === "unchanged") {
    console.log("Orca settings are already in sync.");
  } else if (result.status === "missing") {
    console.error("No Orca settings found; open Orca once, then re-run mise run orca:sync.");
    process.exitCode = 1;
  } else {
    console.error(
      `Orca is running; did not sync ${result.changedKeys.length} drifted setting(s): ${result.changedKeys.join(", ")}. Quit Orca or stop orca-serve, then re-run mise run orca:sync.`,
    );
    process.exitCode = 1;
  }
}
