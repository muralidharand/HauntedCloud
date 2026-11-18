// npm run snapshots                                      (from the repository root: rewrites the keys)
// npm run snapshots --workspace packages/engine -- --check   (the root script does not forward flags)
//
// Review aid, never run in CI: rescans every haunted house and rewrites ONLY the engine-owned fields
// (entryPoints, crownJewels, attackPaths, chokePoints, minimalFixSet) of
// fixtures/haunted-houses/<house>/expected.json. The `fix` text of an edge already in the key is kept;
// a new edge gets the engine's generic fix text, which a person should replace. requiredAccess, notes
// and every other field are left exactly as they are.
//
// It also rewrites `logged`, `stealth` and `label` of every path from the engine. Those three are written BY
// HAND from main.tf and the verified table (haunted-houses.md, "Detection coverage per path"); use `--check`
// to see a disagreement, and never copy engine output over the hand-derived values without a decision.
//
// The answer keys are the contract for the engine. After running this, READ THE GIT DIFF: a changed
// key must be a deliberate decision, not a way to make a failing test pass.
//
//   --check   write nothing; exit 1 if any key differs from the engine output
import { writeFileSync } from 'node:fs';
import { HOUSES_DIR, engineFields, listHouses, readKeyText, renderKey, scanHouse } from './house-answers';

const check = process.argv.includes('--check');
let changed = 0;
for (const house of listHouses()) {
  const before = readKeyText(house);
  const after = renderKey(before, engineFields(scanHouse(house)));
  if (before === after) {
    console.log(`= ${house}: unchanged`);
    continue;
  }
  changed++;
  if (check) {
    console.log(`! ${house}: differs from the engine output`);
  } else {
    writeFileSync(`${HOUSES_DIR}${house}/expected.json`, after);
    console.log(`~ ${house}: expected.json updated (engine-owned fields only); review the git diff`);
  }
}
if (check && changed > 0) process.exit(1);
console.log(changed === 0 ? 'All answer keys match the engine.' : check ? `${changed} key(s) differ.` : `${changed} key(s) rewritten.`);
