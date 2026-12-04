def protected_names:
  "auth\\.json|rclone\\.conf|\\.claude\\.json|\\.kube/config|\\.talos/config|\\.codex/config\\.toml|opencode/opencode\\.json";

def protected_path:
  (type == "string") and
  any(., sub("[*?\\[].*$"; "");
    (endswith("/.env.example") or . == ".env.example" | not) and
    test("(^|/)(\\.env(\\.[[:alnum:]_-]+)*|[^/]+\\.env|secrets\\.yaml|" + protected_names + ")$|(^|/)\\.config/op(/|$)"));

def protected_text:
  gsub("\\.env\\.example"; "") |
  test("(^|[/[:space:]\"'=])(secrets\\.yaml|\\.env(\\.[[:alnum:]_-]+)*($|[^.[:alnum:]_-]))|[[:alnum:]_-]\\.env($|[^.[:alnum:]_-])|\\.config/op/|" + protected_names);

def legacy_block:
  any(split("\n")[]; protected_text or
    test("\\bop (read|inject)\\b|\\bop item get\\b.*--(reveal|fields)|\\bfnox get\\b|(^|[;&|[:space:]])printenv\\b|(^|[;&|][[:space:]]*)env[[:space:]]*($|[;&|>])|security find-(generic|internet)-password.*-w"));

def word($quoted):
  [.Parts[]? | if .Type == "DblQuoted" then word(true)
    elif .Type == "Lit" then
      .Value | gsub(if $quoted then "\\\\(?<char>[\\\\`\"$])" else "\\\\(?<char>.)" end; .char)
    elif .Type == "SglQuoted" then .Value
    else "$" end] | join("");

def argv:
  [.Args[]? | word(false)];

def assignment_argument:
  select(test("^[[:alpha:]_][[:alnum:]_]*\\+?=")) | sub("^[^=]*="; "");

def assignment_values:
  (.Assigns[]?, (select(.Type == "DeclClause") | .Args[]?)) |
  if .Naked then .Value | word(false) | assignment_argument
  else .Value | word(false) end;

def environment_name:
  test("(^|_)(APIKEY|AUTH|CREDENTIALS?|KEY|PASS(WD|WORD)?|SECRET|TOKEN)($|_)"; "i");

# Skip options whose next words are names or literal data, retaining file operands.
def file_operands($tool; $pattern):
  .[0] as $head |
  if length == 0 then []
  elif $head == "--" then .[if $pattern then 2 else 1 end:]
  elif $tool == "jq" and ($head == "--arg" or $head == "--argjson") then
    .[3:] | file_operands($tool; $pattern)
  elif $tool == "jq" and ($head == "--rawfile" or $head == "--slurpfile") then
    [.[2]] + (.[3:] | file_operands($tool; $pattern))
  elif $head == "-f" or $head == "--file" or $head == "--from-file" then
    [.[1]] + (.[2:] | file_operands($tool; false))
  elif $head | test("^(-f.|--(file|from-file)=)") then
    [$head | sub("^(-f|--(file|from-file)=)"; "")] +
    (.[1:] | file_operands($tool; false))
  elif $tool != "jq" and ($head == "-e" or $head == "--regexp") then
    .[2:] | file_operands($tool; false)
  elif $head | startswith("-") then
    .[1:] | file_operands($tool; $pattern)
  elif $pattern then .[1:]
  else . end;

def env_command:
  .[0] as $head |
  if length == 0 then []
  elif $head == "--" then .[1:] | env_command
  elif $head == "-u" or $head == "--unset" or $head == "-C" or $head == "--chdir" then
    .[2:] | env_command
  elif $head | test("^(-|[a-zA-Z_][a-zA-Z_0-9]*=)") then
    .[1:] | env_command
  else . end;

def tool:
  .[0] // "" | split("/") | last // "";

def unwrap:
  tool as $tool |
  if $tool == "command" and (.[1] == "-v" or .[1] == "-V") then .
  elif ["command", "builtin", "exec", "sudo"] | index($tool) != null then
    .[1:] | .[(map(startswith("-")) | index(false) // length):] | unwrap
  elif $tool == "env" then
    .[1:] | env_command | if length == 0 then ["env"] else unwrap end
  else . end;

def shell_script:
  select(tool | test("^(bash|sh|dash|ksh|zsh)$")) |
  (map(test("^-[a-zA-Z]*c[a-zA-Z]*$")) | index(true)) as $flag |
  select($flag != null) | .[$flag + 1] | strings;

def interpreter_code:
  . as $args | to_entries[] |
  if .value == "eval" then
    first($args[.key + 1:][] | select(startswith("-") | not))
  elif .value | test("^(--(eval|print)|-[[:alpha:]]*[ceEp])$") then $args[.key + 1]
  elif .value | test("^--(eval|print)=|^-[ceEp].") then .value | sub("^--(eval|print)=|^-[ceEp]"; "")
  else empty end | strings;

def find_exec_args:
  . as $args | to_entries[] |
  select(.value | test("^-(exec|ok)(dir)?$")) |
  $args[.key + 1:] | .[:([index(";"), index("+")] | map(select(. != null)) | min)];

def blocked_call:
  tool as $tool |
  .[1:] as $args |
  if $tool == "command" and ($args[0] == "-v" or $args[0] == "-V") then false
  elif $tool == "env" then true
  elif $tool == "printenv" then
    ($args | map(select(. != "-0" and . != "--null" and . != "--")) |
      length == 0 or any(.[]; environment_name or contains("$")))
  elif $tool == "op" then
    $args[0] == "read" or $args[0] == "inject" or
    ($args[:2] == ["item", "get"] and any($args[]; test("^--(reveal|fields)(=|$)")))
  elif $tool == "fnox" then $args[0] == "get"
  elif $tool == "security" then
    ($args[0] == "find-generic-password" or $args[0] == "find-internet-password") and
    any($args[]; test("^-[aglsw]*[gw][aglsw]*$"))
  elif ["declare", "export", "local", "readonly", "typeset"] | index($tool) != null then
    any($args[] | assignment_argument; protected_path)
  elif (["echo", "printf", "ls", "stat", "test", "["] | index($tool) != null)
    or ([shell_script] | length > 0) then false
  elif ["jq", "grep", "rg"] | index($tool) != null then
    $args | file_operands($tool; true) | any(.[]; protected_path)
  elif $tool == "find" then
    any($args | find_exec_args | .[]; protected_text)
  else
    any($args[]; sub("^--?[^=]+="; "") | protected_path) or
    (if $tool | test("^(python[0-9.]*|node|deno|bun|ruby|perl)$") then
      any($args | interpreter_code; protected_text)
    elif $tool | test("^(awk|gawk|mawk|nawk|sed|gsed|xargs)$") then
      any($args[]; protected_text)
    else false end)
  end;

if type == "string" then legacy_block
elif .Type == "File" then
  walk(if type == "object" and .Type == "BinaryCmd" and .Op == "|" and
    (.X.Redirs | length == 0) and (.Y.Redirs | length == 0) and
    (.X.Cmd | argv | length == 1 and tool == "env") and
    (.Y.Cmd | argv | .[0] |= (split("/") | last) | . == ["cut", "-d=", "-f1"])
    then del(.X) else . end) |
  if any(.. | objects;
    (.Type == "CallExpr" and (argv | unwrap | blocked_call)) or
    any(assignment_values; protected_path) or
    ((.Type == "CmdSubst" or .Type == "ProcSubst") and
      any(.. | objects | select(.Type == "CallExpr") | argv | unwrap;
        (tool == "echo" or tool == "printf") and any(.[1:][]; protected_path))) or
    (any(.Redirs[]?; (.Op == "<" or .Op == "<>") and (.Word | word(false) | protected_path)))) then true
  else .. | objects | select(.Type == "CallExpr") | argv | unwrap | shell_script end
else
  (.tool_input | .file_path // .filePath // .path) //
  (.toolCall.args | .AbsolutePath // .SearchPath) |
  protected_path
end
