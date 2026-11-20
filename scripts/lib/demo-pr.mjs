// Pure parts of scripts/demo-pr.mjs (no git, no Terraform, no clock): the door text, the BASE file,
// the refusals and the hand-written plan patch. Tested in apps/action/test/demo.test.ts.
export const DEMO_BRANCH = "demo/asylum-extra-door";
export const DEMO_DIR = "demo/asylum-extra-door";
export const DEMO_BASE_HOUSE = "asylum";
export const DOOR_ADDRESS = "aws_lambda_function_url.live";
const SOURCE_ADDRESS = "aws_lambda_function_url.api";
const SOURCE_NAME = "api";
const DOOR_NAME = "live";
const DOOR_QUALIFIER = "live";

const lf = (text) => text.replace(/\r\n/g, "\n");

/** The asylum main.tf with the door block appended (the door text keeps its own vulnerable header). */
export function appendDoor(asylumTf, doorText) {
  return `${lf(asylumTf).replace(/\n+$/, "")}\n\n${lf(doorText).replace(/\n+$/, "")}\n`;
}

/** Content of the BASE file: the house the demo directory is compared with. */
export const baseFileContent = () => `${DEMO_BASE_HOUSE}\n`;

/** Reasons to stop before touching anything; an empty list means go. */
export function refusals({ statusPorcelain, branchExists }) {
  const out = [];
  if (statusPorcelain.trim() !== "") out.push("The working tree is not clean. Commit or stash your changes first.");
  if (branchExists) out.push(`The branch ${DEMO_BRANCH} already exists. Delete it or use another clone.`);
  return out;
}

/** The README of a directory whose plan.json was patched by hand. */
export function handwrittenReadme() {
  return `# INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY
Demo head for the PR bot: the asylum (\`BASE\` = \`${DEMO_BASE_HOUSE}\`) plus one extra internet-facing resource,
\`${DOOR_ADDRESS}\` (a second unauthenticated URL on the asylum function). It opens 1 new entry point
and 2 new attack paths to the two crown jewels.
## plan.json provenance
\`plan.json\` is HAND-PATCHED, not produced by Terraform: Terraform was not installed when it was created.
It is the committed asylum \`plan.json\` with one \`${DOOR_ADDRESS}\` entry added (copied from
\`${SOURCE_ADDRESS}\` with \`qualifier = "${DOOR_QUALIFIER}"\`) in \`planned_values\`, \`resource_changes\` and \`configuration\`.
Regenerate it with real Terraform, offline and plan only (never apply): \`node scripts/demo-pr.mjs\` on a fresh clone.
All values are fake.
`;
}

const clone = (value) => JSON.parse(JSON.stringify(value));

/** Insert a copy of the entry named SOURCE_NAME as the door, right after it. Throws when it is missing. */
function addAfter(list, where, change) {
  const i = list.findIndex((r) => r.address === SOURCE_ADDRESS);
  if (i < 0) throw new Error(`${SOURCE_ADDRESS} not found in ${where} of the asylum plan`);
  const copy = clone(list[i]);
  copy.address = DOOR_ADDRESS;
  copy.name = DOOR_NAME;
  change(copy);
  list.splice(i + 1, 0, copy);
}

/** The asylum plan with the door added by hand: same shape Terraform writes for the extra resource. */
export function patchPlanWithDoor(asylumPlan) {
  const plan = clone(asylumPlan);
  addAfter(plan.planned_values.root_module.resources, "planned_values", (r) => {
    r.values.qualifier = DOOR_QUALIFIER;
  });
  addAfter(plan.resource_changes, "resource_changes", (r) => {
    r.change.after.qualifier = DOOR_QUALIFIER;
  });
  addAfter(plan.configuration.root_module.resources, "configuration", (r) => {
    r.expressions.qualifier = { constant_value: DOOR_QUALIFIER };
  });
  return plan;
}

/** Same normalisation as scripts/fixtures-plan.mjs: no timestamp, sorted relevant_attributes, 2-space JSON. */
export function normalizePlanJson(json) {
  const parsed = JSON.parse(json);
  delete parsed.timestamp;
  if (Array.isArray(parsed.relevant_attributes)) {
    const key = (r) => `${r.resource}\u0000${JSON.stringify(r.attribute)}`;
    parsed.relevant_attributes.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  }
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/**
 * The demo head without git or Terraform: the head main.tf, the BASE file, and the hand-patched plan.
 * `read(relativePath)` returns the text of a file of the repository.
 */
export function buildDemoFiles(read) {
  const tf = appendDoor(read("fixtures/haunted-houses/asylum/main.tf"), read("scripts/lib/demo-door.tf.txt"));
  const plan = patchPlanWithDoor(JSON.parse(read("fixtures/haunted-houses/asylum/plan.json")));
  return { tf, base: baseFileContent(), plan: `${JSON.stringify(plan, null, 2)}\n`, readme: handwrittenReadme() };
}