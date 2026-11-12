/** Default MITRE ATT&CK technique per edge kind (see graph-model.md). */
import type { EdgeKind } from './model';

export const DEFAULT_TECHNIQUES: Readonly<Record<EdgeKind, string>> = {
  network: 'T1190',
  'runs-as': 'T1552.005',
  assume: 'T1078.004',
  'pass-role': 'T1548',
  escalate: 'T1098',
  read: 'T1530',
  write: 'T1565',
  invoke: 'T1648',
  credential: 'T1552',
  prompt: 'OWASP LLM01',
};
