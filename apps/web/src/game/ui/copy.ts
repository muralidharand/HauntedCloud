/**
 * Every plain-language string the first-run help uses. The single source is `.kiro/steering/game-design.md`
 * ("Plain meanings, intro and first-run wording"); `copy.test.ts` keeps this file equal to it.
 */
export const INTRO_CARDS = [
  'You are the attacker.',
  'Start at a haunted door: something open to the internet.',
  'Reach a golden pumpkin: sensitive data. Then switch sides and seal the route.',
] as const;

export type CoachTarget = 'door' | 'key-ring' | 'pumpkin' | 'seal';
export const COACH_MARKS: readonly { target: CoachTarget; text: string }[] = [
  { target: 'door', text: 'This is a haunted door: a service anyone on the internet can reach, like a public load balancer.' },
  { target: 'key-ring', text: 'A skeleton key is a stolen credential: the API token or role your app runs with.' },
  { target: 'pumpkin', text: 'The golden pumpkin is the data an attacker wants, like a customer database or a secret.' },
  { target: 'seal', text: 'You got in. Now switch sides: this button opens the cheapest fix that closes your route.' },
];

export const GOAL_LINES = {
  choosing: 'Choose a haunted door: something open to the internet.',
  playing: 'Reach a golden pumpkin.',
  won: 'You reached the data. Now switch sides and seal the route.',
  sealed: 'Route sealed.',
} as const;

export const WIN_TITLE = 'You reached the data.';
export const SEAL_BUTTON = 'Now seal it';
export const NO_SINGLE_FIX = 'No single fix closes this route; open the Fix tab to see the options.';

export interface Tip {
  /** Stable id used by `<Tip id=...>`. */
  id: string;
  /** The "Item" cell of the steering table. */
  item: string;
  /** What the screen says. */
  name: string;
  meaning: string;
  /** "In the cloud" line, or '' when the item is only part of the game. */
  cloud: string;
}

export const TIPS: readonly Tip[] = [
  { id: 'weight-par', item: 'Weight and par', name: 'Weight N · par M', meaning: 'Effort your route took. Par is the cheapest route; at or under par is perfect.', cloud: 'Lower means easier for an attacker: fewer, simpler steps.' },
  { id: 'menace', item: 'Menace level', name: 'Menace level N', meaning: 'Risk score (0 to 100) of the top route.', cloud: 'How likely and damaging the best attack route is.' },
  { id: 'stealth', item: 'Stealth', name: 'Stealth N%', meaning: "Share of the route's steps that no log would record.", cloud: 'A step with no CloudTrail or flow log leaves no trace.' },
  { id: 'visibility', item: 'Visibility labels', name: 'Silent end to end / Visibility unknown / Partly visible', meaning: 'Silent: no step is logged. Unknown: the plan does not say. Partly: some steps are logged.', cloud: 'Whether your CloudTrail and flow logs would show this attack.' },
  { id: 'first-seen', item: 'First seen', name: 'First seen at step N of M', meaning: 'The first step a log would record.', cloud: 'The earliest moment a defender could notice.' },
  { id: 'skeleton-key', item: 'Skeleton key', name: 'Keys', meaning: 'A stolen credential picked up on the route.', cloud: 'A role or token your app runs with; whoever steals it acts as your app.' },
  { id: 'cursed-key', item: 'Cursed key', name: 'Cursed key', meaning: 'The route turned a normal credential into admin.', cloud: 'Privilege escalation: a permission like iam:PassRole lets a role grant itself more.' },
  { id: 'bridge', item: 'Bridge', name: 'N bridge(s)', meaning: 'A corridor where one fix closes several routes (a choke point).', cloud: 'The one permission or network rule many attack routes share.' },
  { id: 'rooms-not-shown', item: 'Rooms not shown', name: 'N rooms not shown', meaning: 'Parts of the cloud outside the maze; the plain view shows all.', cloud: 'Resources that are not on the shown routes.' },
  { id: 'door', item: 'Haunted door', name: 'Haunted door', meaning: 'An entry point.', cloud: 'A service reachable from the internet, like a public load balancer.' },
  { id: 'pumpkin', item: 'Golden pumpkin', name: 'Golden pumpkin', meaning: 'A crown jewel.', cloud: 'Data worth stealing, like a customer bucket or a database password.' },
  { id: 'trail', item: 'Ghost trail', name: 'Ghost trail', meaning: 'An attack path.', cloud: 'A chain of steps from the internet to the data.' },
  { id: 'red-fog', item: 'Red fog', name: 'Red fog', meaning: 'Blast radius: everything reachable from here, hop by hop.', cloud: 'What an attacker can touch after taking over this one resource.' },
  { id: 'corridor-states', item: 'Corridor states', name: 'maybe / residual / new', meaning: 'Maybe: only if a condition holds. Residual: still open after a fix. New: made by the fix.', cloud: 'An IAM condition we cannot evaluate; a fix that left a path open; a fix that added access.' },
  { id: 'ward', item: 'Garlic ward', name: 'Garlic ward', meaning: 'A fix closed this corridor.', cloud: 'The permission or rule was removed or narrowed in Terraform.' },
  { id: 'not-logged', item: 'Not logged', name: 'not logged', meaning: 'No log would record this step.', cloud: 'The action leaves no CloudTrail or flow log entry.' },
  { id: 'lantern', item: "Jack-o'-lantern", name: "Jack-o'-lantern", meaning: 'A decoy trap that records and alerts when touched.', cloud: 'A fake secret or bucket nobody should read; any read is an alarm.' },
  { id: 'type-compute', item: 'Room type compute', name: 'compute', meaning: 'A server or function.', cloud: 'An EC2 instance, a container or a Lambda function.' },
  { id: 'type-identity', item: 'Room type identity', name: 'identity', meaning: 'An IAM role or user.', cloud: 'The credentials a workload runs with, like the API token your app uses.' },
  { id: 'type-data', item: 'Room type data', name: 'data', meaning: 'A bucket or database.', cloud: 'An S3 bucket, an RDS database or a DynamoDB table.' },
  { id: 'type-secret', item: 'Room type secret', name: 'secret', meaning: 'A stored password or key.', cloud: 'A Secrets Manager secret or an SSM SecureString.' },
  { id: 'type-entry', item: 'Room type entry', name: 'entry', meaning: 'A public endpoint.', cloud: 'A load balancer, an API gateway or a function URL.' },
  { id: 'type-policy', item: 'Room type policy', name: 'policy', meaning: 'A permission document.', cloud: 'An IAM policy that says who may do what.' },
  { id: 'type-ai', item: 'Room type ai', name: 'ai', meaning: 'An AI agent.', cloud: 'A Bedrock agent or chatbot that a prompt could trick.' },
  { id: 'type-logging', item: 'Room type logging', name: 'logging', meaning: 'A log or a detector.', cloud: 'A CloudTrail trail, a flow log or a GuardDuty detector.' },
  { id: 'minimap', item: 'Minimap', name: 'Map', meaning: 'Where you are in the whole maze.', cloud: 'The full cloud, zoomed out.' },
  { id: 'restart', item: 'Restart', name: 'Restart', meaning: 'Start the run again from the doors.', cloud: '' },
  { id: 'back', item: 'Back', name: 'Back', meaning: 'Undo your last move.', cloud: '' },
  { id: 'ghost', item: 'Watch the ghost', name: 'Watch the ghost', meaning: "Replays the engine's top attack path, step by step.", cloud: 'The route a real attacker would take from the internet to the data.' },
  { id: 'replay', item: 'Replay controls', name: 'Next step / Stop', meaning: 'Move the replay on one step, or end it.', cloud: '' },
  { id: 'lights-on', item: 'Lights on', name: 'Lights on', meaning: 'Switch to the plain graph view.', cloud: '' },
  { id: 'reduce-motion', item: 'Reduce motion', name: 'Reduce motion', meaning: 'Turns off shaking, flashing and movement effects.', cloud: '' },
  { id: 'how-to-play', item: 'How to play', name: 'How to play', meaning: 'Shows the three intro cards and a glossary of these tips.', cloud: '' },
  { id: 'sound', item: 'Sound', name: 'Sound', meaning: 'Footstep, key, ward and alarm sounds. Off until you turn it on.', cloud: '' },
];

export type TipId = (typeof TIPS)[number]['id'];
export const tipById = (id: string): Tip | undefined => TIPS.find((t) => t.id === id);
