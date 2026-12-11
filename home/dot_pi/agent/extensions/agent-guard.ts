import { execFileSync } from "node:child_process";

const guard = `${process.env.HOME}/.agents/hooks/agent-guard`;
const run = (mode: string, input: string) =>
  execFileSync(guard, [mode], { input, encoding: "utf8", stdio: "pipe" });

export default function (pi) {
  pi.on("tool_call", async (event) => {
    try {
      run("pre", JSON.stringify({ tool_input: event.input }));
    } catch (error) {
      return { block: true, reason: String(error.stderr || error.message).trim() };
    }
  });
  pi.on("tool_result", async (event) => {
    // Scan every result once, and redact part by part only when that finds
    // something. The guard drops trailing newlines, as command substitution does.
    const texts = event.content.filter((part) => part.type === "text").map((part) => part.text);
    if (event.structuredContent !== undefined) texts.push(JSON.stringify(event.structuredContent));
    const text = texts.join("\n");
    if (run("redact", text) === text.replace(/\n+$/, "")) return;
    const content = event.content.map((part) =>
      part.type === "text" ? { ...part, text: run("redact", part.text) } : part,
    );
    return { content, structuredContent: undefined };
  });
}
