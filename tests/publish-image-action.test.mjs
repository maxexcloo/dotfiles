import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";

const action = readFileSync(
  new URL("../.github/actions/publish-image/action.yaml", import.meta.url),
  "utf8",
);
const script = action
  .match(/name: Set Version[\s\S]*?run: \|\n([\s\S]*?)\n {4}- /)[1]
  .replace(/^ {8}/gm, "");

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
      IMAGE: "ghcr.io/example/app",
      PUSH_LATEST: "true",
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
  assert.equal(
    output,
    `version=${version}\ntags<<EOF\ntype=raw,value=${version}\ntype=raw,value=latest\nEOF\n`,
  );
});

test("uses the version it is given", (t) => {
  assert.equal(
    setVersion(t, { VERSION: "v1.2.3" }).output,
    "version=v1.2.3\ntags<<EOF\ntype=raw,value=v1.2.3\ntype=raw,value=latest\nEOF\n",
  );
});

test("leaves latest alone when push-latest is false", (t) => {
  assert.equal(
    setVersion(t, { PUSH_LATEST: "false", VERSION: "v1.2.3" }).output,
    "version=v1.2.3\ntags<<EOF\ntype=raw,value=v1.2.3\nEOF\n",
  );
});

test("fails on an empty image or an invalid version", (t) => {
  for (const [inputs, message] of [
    [{ IMAGE: "" }, /image input is empty/],
    [{ VERSION: "feature/one" }, /isn't a valid image tag/],
    [{ VERSION: "1.0\ntype=raw,value=other" }, /isn't a valid image tag/],
  ]) {
    const { output, status, stdout } = setVersion(t, inputs);
    assert.equal(status, 1);
    assert.match(stdout, message);
    assert.equal(output, "");
  }
});
