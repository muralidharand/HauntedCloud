// Minimal secret scan used by the Kiro "secret-scan-new-files" hook.
// Flags real-looking AWS access keys and private keys. Fake fixture keys are allowlisted.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "coverage", ".terraform"]);
// The action's bundle is committed, so it is scanned even though other dist/ folders are build output.
const SCAN_DIST = new Set([join("apps", "action", "dist")]);
const ALLOW = [/AKIAEXAMPLE[A-Z0-9]*/g, /AKIAIOSFODNN7EXAMPLE/g];
const PATTERNS = [
  { name: "AWS access key ID", re: /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { name: "Private key block", re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
];

const isActionDist = (p) => relative(process.cwd(), p).startsWith(join("apps", "action", "dist"));
function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (SKIP_DIRS.has(name) && !SCAN_DIST.has(relative(process.cwd(), p))) continue;
    const s = statSync(p);
    if (s.isDirectory()) yield* walk(p);
    else if (s.size < 8_000_000 || isActionDist(p)) yield p; // the committed bundle is scanned whatever its size
  }
}

let hits = 0;
// `--list` prints the files that are scanned (used by apps/action/test/secret-scan.test.ts) and exits.
if (process.argv.includes("--list")) {
  for (const file of walk(process.cwd())) console.log(relative(process.cwd(), file).replace(/\\/g, "/"));
  process.exit(0);
}
for (const file of walk(process.cwd())) {
  let text = readFileSync(file, "utf8");
  for (const a of ALLOW) text = text.replace(a, "");
  for (const { name, re } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      hits++;
      console.error(`⚠️  ${name} in ${file}: ${m[0].slice(0, 8)}…`);
    }
  }
}
if (hits) {
  console.error(`\n${hits} possible secret(s) found. Remove them before committing.`);
  process.exit(1);
}
console.log("✅ No real-looking secrets found.");
