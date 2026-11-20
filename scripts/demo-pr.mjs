// node scripts/demo-pr.mjs [--handwritten]
// Creates the branch demo/asylum-extra-door: a copy of the asylum main.tf plus one extra internet-facing resource,
// with its plan.json, committed. For opening a real pull request (see docs/PR_BOT.md).
//
// - Terraform runs only as init / plan / show, offline, in a temporary directory. Never apply.
// - Without Terraform, pass --handwritten: the committed asylum plan is patched with the extra resource and the
//   README says so.
// - No push and no network. You push the branch and open the PR yourself.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildDemoFiles,
  DEMO_BRANCH,
  DEMO_DIR,
  normalizePlanJson,
  refusals,
} from "./lib/demo-pr.mjs";
import { fail, requireTerraform, terraform } from "./lib/terraform.mjs";

const handwritten = process.argv.includes("--handwritten");
const git = (...args) => {
  const r = spawnSync("git", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout;
};
const read = (rel) => readFileSync(rel, "utf8");

try {
  if (!existsSync(join("fixtures", "haunted-houses", "asylum", "main.tf"))) {
    throw new Error("Run this from the repository root.");
  }
  const branchExists = spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${DEMO_BRANCH}`]).status === 0;
  const problems = refusals({ statusPorcelain: git("status", "--porcelain"), branchExists });
  if (problems.length > 0) throw new Error(problems.join("\n"));

  // Everything is prepared before git is touched, so a failure leaves the repository as it was.
  const files = buildDemoFiles(read);
  if (!handwritten) {
    console.log(requireTerraform()); // stops with install instructions when Terraform is missing
    const dir = mkdtempSync(join(tmpdir(), "haunted-demo-"));
    try {
      writeFileSync(join(dir, "main.tf"), files.tf);
      const init = terraform(["init", "-input=false", "-backend=false", "-no-color"], dir);
      if (init.status !== 0) fail("demo", "init", init);
      const plan = terraform(["plan", "-input=false", "-lock=false", "-refresh=false", "-no-color", "-out=plan.out"], dir);
      if (plan.status !== 0) fail("demo", "plan", plan);
      const show = terraform(["show", "-json", "plan.out"], dir);
      if (show.status !== 0) fail("demo", "show", show);
      files.plan = normalizePlanJson(show.stdout);
      files.readme = [
        "# INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY",
        "Demo head for the PR bot: the asylum (`BASE` = `asylum`) plus one extra internet-facing resource,",
        "`aws_lambda_function_url.live`. `plan.json` was produced by Terraform, offline, plan only (never apply).",
        "All values are fake.",
        "",
      ].join("\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  git("checkout", "-b", DEMO_BRANCH);
  mkdirSync(DEMO_DIR, { recursive: true });
  writeFileSync(join(DEMO_DIR, "main.tf"), files.tf);
  writeFileSync(join(DEMO_DIR, "BASE"), files.base);
  writeFileSync(join(DEMO_DIR, "plan.json"), files.plan);
  writeFileSync(join(DEMO_DIR, "README.md"), files.readme);
  git("add", DEMO_DIR);
  git("commit", "-m", "demo: asylum with one extra haunted door");
  console.log(`\n✅ Created and checked out ${DEMO_BRANCH} (plan: ${handwritten ? "hand-patched" : "Terraform"}).`);
  console.log("Next, when you are ready (this script never pushes):");
  console.log(`  git push -u origin ${DEMO_BRANCH}`);
  console.log("  then open a pull request into your default branch and wait for the Attack path check.");
} catch (err) {
  console.error(`\n${err.message}`);
  process.exit(1);
}
