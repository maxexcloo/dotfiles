import { execFileSync } from "node:child_process";
import { Plugin } from "@opencode/plugin";

const guard = `${process.env.HOME}/.agents/hooks/agent-guard`;
const withheld = "[agent-guard failed, so it withheld this output]";
const run = (mode, input) =>
  execFileSync(guard, [mode], { input, encoding: "utf8", maxBuffer: Infinity, stdio: "pipe" });
const scrub = (value) => {
  const output = run("scrub", JSON.stringify(value));
  return output ? JSON.parse(output) : value;
};

export default Plugin.define({
  id: "agent-guard",
  setup: async (ctx) => {
    await ctx.tool.hook("execute.before", (event) => {
      try {
        run("pre", JSON.stringify({ tool_input: event.input }));
      } catch (error) {
        throw new Error(String(error.stderr || error.message).trim());
      }
    });

    await ctx.tool.hook("execute.after", (event) => {
      try {
        if (event.status === "error") {
          event.error.message = scrub(event.error.message);
          return;
        }
        // A result carries the same text in model-visible content parts and in
        // the tool's typed output, so scan and scrub both fields together.
        const payload = {};
        if (event.result.content !== undefined) payload.content = event.result.content;
        if (event.result.output !== undefined) payload.output = event.result.output;
        const output = run("scrub", JSON.stringify(payload));
        if (output) event.result = { ...event.result, ...JSON.parse(output) };
      } catch {
        if (event.status === "error") {
          event.error.message = withheld;
          return;
        }
        const next = { ...event.result };
        if (next.content !== undefined) next.content = [{ type: "text", text: withheld }];
        if (next.output !== undefined) next.output = withheld;
        event.result = next;
      }
    });
  },
});
