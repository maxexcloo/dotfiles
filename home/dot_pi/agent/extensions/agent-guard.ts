import { execFileSync } from "node:child_process";

const guard = `${process.env.HOME}/.agents/hooks/agent-guard`;
const run = (mode: string, value: unknown) =>
  execFileSync(guard, [mode], { input: JSON.stringify(value), encoding: "utf8", stdio: "pipe" });

export default function (pi) {
  pi.on("tool_call", async (event) => {
    try {
      run("pre", { tool_input: event.input });
    } catch (error) {
      return { block: true, reason: String(error.stderr || error.message).trim() };
    }
  });
  pi.on("tool_result", async ({ content, details, structuredContent }) => {
    const output = run("scrub", { content, details, structuredContent });
    if (output) return JSON.parse(output);
  });
}
