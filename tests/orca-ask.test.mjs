import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../home/dot_local/bin/executable_orca-ask", import.meta.url));

test("launches a prompt only when it has a title", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orca-ask-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const prompts = join(home, ".agents/prompts");
  const bin = join(home, "bin");
  mkdirSync(prompts, { recursive: true });
  mkdirSync(bin);
  const command = (name, body) =>
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // Both stubs log their arguments to stderr, as orca-ask uses or discards their stdout.
  command(
    "orca",
    `if [ "$2" = installed ]; then
  echo '{"ok":true,"result":{"agents":[{"id":"claude","name":"Claude"}]}}'
else
  printf '%s\\n' "$@" >&2
fi`,
  );
  command("fzf", `printf '%s\\n' "$@" >&2\ncat`);
  const ask = (content) => {
    writeFileSync(join(prompts, "example.md"), content);
    return spawnSync("sh", [script, "example"], {
      encoding: "utf8",
      env: {
        ...env,
        HOME: home,
        ORCA_CLI_COMMAND: join(bin, "orca"),
        PATH: `${bin}:${env.PATH}`,
      },
    });
  };

  const titled = ask("# Example Title\n\nBody\n");
  assert.equal(titled.status, 0, titled.stderr);
  assert.match(titled.stderr, /^--header=Example Title$/m);
  assert.match(titled.stderr, /^Body$/m);
  assert.doesNotMatch(titled.stderr, /^--surface$/m);
  for (const content of ["", "Body\n", "# \nBody\n"]) {
    const untitled = ask(content);
    assert.equal(untitled.status, 1);
    assert.match(untitled.stderr, /^orca-ask: .*example\.md has no "# Title" line\n$/);
  }
});
