// npm run fixtures:validate [house]
// Runs `terraform init -backend=false` and `terraform validate` per house in a temporary copy.
import { fail, listHouses, requireTerraform, terraform, withTempCopy } from "./lib/terraform.mjs";

try {
  console.log(requireTerraform());
  for (const house of listHouses()) {
    withTempCopy(house, (dir) => {
      const init = terraform(["init", "-input=false", "-backend=false", "-no-color"], dir);
      if (init.status !== 0) fail(house, "init", init);
      const val = terraform(["validate", "-no-color"], dir);
      if (val.status !== 0) fail(house, "validate", val);
      console.log(`✅ ${house}: terraform validate passed`);
    });
  }
} catch (err) {
  console.error(`\n${err.message}`);
  process.exit(1);
}
