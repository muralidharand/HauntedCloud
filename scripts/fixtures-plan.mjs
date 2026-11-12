// npm run fixtures:plan [house]
// Generates plan.json for each house with real Terraform, offline, plan only (never apply):
//   terraform init && terraform plan -out plan.out && terraform show -json plan.out
// Runs in a temporary copy; only plan.json is written back to the house directory.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOUSES_DIR, fail, listHouses, requireTerraform, terraform, withTempCopy } from "./lib/terraform.mjs";

try {
  console.log(requireTerraform());
  for (const house of listHouses()) {
    const json = withTempCopy(house, (dir) => {
      const init = terraform(["init", "-input=false", "-backend=false", "-no-color"], dir);
      if (init.status !== 0) fail(house, "init", init);
      const plan = terraform(
        ["plan", "-input=false", "-lock=false", "-refresh=false", "-no-color", "-out=plan.out"],
        dir,
      );
      if (plan.status !== 0) fail(house, "plan", plan);
      const show = terraform(["show", "-json", "plan.out"], dir);
      if (show.status !== 0) fail(house, "show", show);
      return show.stdout;
    });
    const parsed = JSON.parse(json);
    delete parsed.timestamp; // makes output stable between runs
    // Terraform emits relevant_attributes in a different order on every run: sort them.
    if (Array.isArray(parsed.relevant_attributes)) {
      const key = (r) => `${r.resource}\u0000${JSON.stringify(r.attribute)}`;
      parsed.relevant_attributes.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    }
    writeFileSync(join(HOUSES_DIR, house, "plan.json"), JSON.stringify(parsed, null, 2) + "\n");
    const n = parsed.resource_changes?.length ?? 0;
    console.log(`✅ ${house}: plan.json written (${n} resources)`);
  }
} catch (err) {
  console.error(`\n${err.message}`);
  process.exit(1);
}
