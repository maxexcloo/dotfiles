import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";

const action = readFileSync(
  new URL("../.github/actions/mise/action.yaml", import.meta.url),
  "utf8",
);
const script = action
  .match(/name: Select Tools[\s\S]*?run: \|\n([\s\S]*?)\n {4}- /)[1]
  .replace(/^ {8}/gm, "");

test("adds each base tool once to the tools a job names", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "mise-action-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const output = join(directory, "output");
  const select = (tools, base = "true") => {
    rmSync(output, { force: true });
    execFileSync("bash", ["-eo", "pipefail", "-c", script], {
      env: { ...env, BASE_TOOLS: base, GITHUB_OUTPUT: output, TOOLS: tools },
    });
    return readFileSync(output, "utf8");
  };

  assert.equal(select("all"), "install=true\ninstall_args=\n");
  assert.equal(select(""), "install=true\ninstall_args=arbitre node oxfmt\n");
  assert.equal(
    select("arbitre node oxfmt ruff"),
    "install=true\ninstall_args=arbitre node oxfmt ruff\n",
  );
  assert.equal(
    select("node@24\n  npm:oxfmt-plugin\n"),
    "install=true\ninstall_args=node@24 npm:oxfmt-plugin arbitre oxfmt\n",
  );
  assert.equal(select("uv", "false"), "install=true\ninstall_args=uv\n");
  assert.equal(select("", "false"), "install=false\ninstall_args=\n");
});
