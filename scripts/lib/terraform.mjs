// Shared helpers for the fixture scripts. Terraform is only ever run as init / validate / plan / show,
// always inside a temporary copy of a house. `apply` is never run (and is refused here).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const HOUSES_DIR = resolve("fixtures", "haunted-houses");
export const HOUSE_NAMES = ["manor", "asylum", "possessed-lab"];
const TERRAFORM = process.env.TERRAFORM_BIN || "terraform";
const ALLOWED = new Set(["init", "validate", "plan", "show", "version"]);

export function terraform(args, cwd) {
  if (!ALLOWED.has(args[0])) throw new Error(`terraform ${args[0]} is not allowed in fixture scripts`);
  const res = spawnSync(TERRAFORM, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, TF_IN_AUTOMATION: "1", TF_INPUT: "0", CHECKPOINT_DISABLE: "1" },
  });
  if (res.error) {
    if (res.error.code === "ENOENT") {
      throw new Error(
        "terraform was not found on the PATH. Install it (see docs/SETUP.md) or set TERRAFORM_BIN to the executable.",
      );
    }
    throw res.error;
  }
  return res;
}

export function requireTerraform() {
  const res = terraform(["version"], process.cwd());
  if (res.status !== 0) throw new Error(`terraform version failed:\n${res.stderr}`);
  return res.stdout.split("\n")[0].trim();
}

export function listHouses() {
  const present = readdirSync(HOUSES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  const only = process.argv[2];
  const houses = only ? [only] : HOUSE_NAMES;
  for (const h of houses) {
    if (!present.includes(h) || !existsSync(join(HOUSES_DIR, h, "main.tf"))) {
      throw new Error(`House "${h}" has no main.tf (looked in ${HOUSES_DIR})`);
    }
  }
  return houses;
}

/** Copy only main.tf into a temp dir so .terraform/, state and plan.out never land in fixtures/. */
export function withTempCopy(house, fn) {
  const dir = mkdtempSync(join(tmpdir(), `haunted-${house}-`));
  try {
    cpSync(join(HOUSES_DIR, house, "main.tf"), join(dir, "main.tf"));
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function fail(house, step, res) {
  throw new Error(`[${house}] terraform ${step} failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
}
