import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";
import { stepScript } from "./helpers.mjs";

const script = stepScript("publish-image", "Set Version");

const setVersion = (t, inputs = {}) => {
  const directory = mkdtempSync(join(tmpdir(), "publish-image-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const output = join(directory, "output");
  writeFileSync(output, "");
  const result = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
    encoding: "utf8",
    env: {
      ...env,
      GITHUB_OUTPUT: output,
      GITHUB_RUN_NUMBER: "34",
      VERSION: "",
      ...inputs,
    },
  });
  return { ...result, output: readFileSync(output, "utf8") };
};

test("versions an image by UTC date and run number", (t) => {
  const today = () => {
    const now = new Date();
    return `${now.getUTCFullYear()}.${now.getUTCMonth() + 1}.${now.getUTCDate()}-34`;
  };
  const before = today();
  const { output, status } = setVersion(t);
  assert.equal(status, 0);
  const version = output.match(/^version=(.*)$/m)[1];
  // The date can change while the script runs.
  assert.ok([before, today()].includes(version), version);
  assert.equal(output, `version=${version}\n`);
});

test("uses the version it is given", (t) => {
  assert.equal(setVersion(t, { VERSION: "v1.2.3" }).output, "version=v1.2.3\n");
});

test("fails on an invalid version", (t) => {
  for (const VERSION of ["feature/one", "1.0\ntype=raw,value=other"]) {
    const { output, status, stdout } = setVersion(t, { VERSION });
    assert.equal(status, 1);
    assert.match(stdout, /isn't a valid image tag/);
    assert.equal(output, "");
  }
});
