#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
function getArg(name, def = null) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
}

const stepNum = getArg("--step", "01");
const stepTitle = getArg("--title", "MiniMax-M4 Session");
const promptFile = getArg("--prompt-file");
const metricsFile = getArg("--metrics-file");
const continueSession = args.includes("--continue");
const maxTurns = getArg("--max-turns", "40");

if (!promptFile || !fs.existsSync(promptFile)) {
  console.error("Missing --prompt-file");
  process.exit(1);
}

const promptText = fs.readFileSync(promptFile, "utf8").trim();

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  magenta: "\x1b[35m",
  red: "\x1b[31m",
  blue: "\x1b[34m",
  bgDark: "\x1b[48;5;235m",
};

const bar = "═".repeat(92);
console.log(`${C.cyan}${C.bold}╔${bar}╗${C.reset}`);
console.log(`${C.cyan}${C.bold}║${C.reset}  ${C.bold}CLAUDE CODE CLI${C.reset}  │  ${C.green}${C.bold}Model: MiniMax-M4${C.reset}  │  ${C.dim}Endpoint: api.minimax.io/anthropic${C.reset}         ${C.cyan}${C.bold}║${C.reset}`);
console.log(`${C.cyan}${C.bold}║${C.reset}  ${C.yellow}Step ${stepNum}:${C.reset} ${stepTitle.padEnd(79)}${C.cyan}${C.bold}║${C.reset}`);
console.log(`${C.cyan}${C.bold}╚${bar}╝${C.reset}\n`);

console.log(`${C.magenta}${C.bold}▶ USER PROMPT:${C.reset}`);
for (const line of promptText.split("\n")) {
  console.log(`  ${C.dim}│${C.reset} ${line}`);
}
console.log(`\n${C.green}${C.bold}▶ MiniMax-M4 EXECUTING...${C.reset}\n`);

const env = {
  ...process.env,
  ANTHROPIC_BASE_URL: "https://api.minimax.io/anthropic",
  ANTHROPIC_AUTH_TOKEN: process.env.MINIMAX_API_KEY || "",
  ANTHROPIC_MODEL: "MiniMax-M4",
  ANTHROPIC_DEFAULT_SONNET_MODEL: "MiniMax-M4",
  ANTHROPIC_DEFAULT_OPUS_MODEL: "MiniMax-M4",
  ANTHROPIC_DEFAULT_HAIKU_MODEL: "MiniMax-M4",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  API_TIMEOUT_MS: "600000",
};
delete env.MINIMAX_API_KEY;

const claudeArgs = [
  "-p",
  promptText,
  "--model",
  "MiniMax-M4",
  "--permission-mode",
  "bypassPermissions",
  "--output-format",
  "stream-json",
  "--verbose",
  "--max-turns",
  String(maxTurns),
];
if (continueSession) claudeArgs.push("--continue");

const startTs = Date.now();
const child = spawn("claude", claudeArgs, {
  cwd: "/workspace/bodycam_fps",
  env,
  stdio: ["ignore", "pipe", "pipe"],
});

let buf = "";
let finalResult = null;
const toolsUsed = [];
let assistantText = "";

child.stdout.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  const lines = buf.split("\n");
  buf = lines.pop() || "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let ev;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      continue;
    }

    if (ev.type === "assistant" && ev.message?.content) {
      for (const block of ev.message.content) {
        if (block.type === "thinking" && block.thinking) {
          const preview = block.thinking.replace(/\s+/g, " ").slice(0, 140);
          console.log(`${C.dim}  [MiniMax-M4 thinking] ${preview}...${C.reset}`);
        } else if (block.type === "tool_use") {
          const target =
            block.input?.file_path ||
            block.input?.path ||
            block.input?.command?.slice(0, 80) ||
            block.input?.pattern ||
            "";
          toolsUsed.push({ name: block.name, target });
          console.log(`${C.blue}${C.bold}  ⚙ Tool: ${block.name}${C.reset} ${C.dim}${target}${C.reset}`);
        } else if (block.type === "text" && block.text) {
          assistantText += block.text + "\n";
          console.log(`\n${C.green}[MiniMax-M4]${C.reset} ${block.text}\n`);
        }
      }
    } else if (ev.type === "result") {
      finalResult = ev;
    }
  }
});

child.stderr.on("data", (chunk) => {
  const s = chunk.toString("utf8");
  // Filter noisy internal warnings, never leak secrets
  if (!s.includes("unrecognized_model") && !s.includes("API_KEY")) {
    process.stderr.write(`${C.dim}${s}${C.reset}`);
  }
});

child.on("close", (code) => {
  const elapsedSec = ((Date.now() - startTs) / 1000).toFixed(1);
  const usage = finalResult?.usage || {};
  const modelUsage = finalResult?.modelUsage?.["MiniMax-M4"] || {};
  const summary = {
    step: stepNum,
    title: stepTitle,
    model: "MiniMax-M4",
    endpoint: "https://api.minimax.io/anthropic",
    exitCode: code,
    elapsedSec: Number(elapsedSec),
    numTurns: finalResult?.num_turns ?? null,
    inputTokens: modelUsage.inputTokens ?? usage.input_tokens ?? null,
    outputTokens: modelUsage.outputTokens ?? usage.output_tokens ?? null,
    cacheReadTokens: modelUsage.cacheReadInputTokens ?? usage.cache_read_input_tokens ?? null,
    costUSD: finalResult?.total_cost_usd ?? null,
    toolsUsedCount: toolsUsed.length,
    toolsUsed: toolsUsed.slice(0, 100),
    resultPreview: (finalResult?.result || assistantText).slice(0, 4000),
  };

  console.log(`\n${C.cyan}${C.bold}────────────────────────────────────────────────────────────────────────────────────────────${C.reset}`);
  console.log(
    `${C.green}${C.bold}✓ Step ${stepNum} Complete${C.reset} │ ${C.bold}Model: MiniMax-M4${C.reset} │ Time: ${elapsedSec}s │ Turns: ${summary.numTurns ?? "?"} │ In: ${summary.inputTokens ?? "?"} tok │ Out: ${summary.outputTokens ?? "?"} tok │ Tools: ${toolsUsed.length}`
  );
  console.log(`${C.cyan}${C.bold}────────────────────────────────────────────────────────────────────────────────────────────${C.reset}\n`);

  if (metricsFile) {
    fs.writeFileSync(metricsFile, JSON.stringify(summary, null, 2));
  }
  process.exit(code ?? 0);
});
