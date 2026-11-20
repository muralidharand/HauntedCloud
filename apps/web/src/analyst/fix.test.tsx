// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useReducer } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { proposeFixes, renderPatch, validateFixes, type Validation } from '@hauntedcloud/engine';
import { BeforeAfterCard } from './BeforeAfterCard';
import { FixTab } from './FixTab';
import { HOUSES } from './houses';
import { loadPlan, type ScanSession } from './load';
import { PatchViewer } from './PatchViewer';
import { initialState, reducer, type State } from './state';

afterEach(cleanup);

function session(id: string, withTf = true): ScanSession {
  const house = HOUSES.find((h) => h.id === id)!;
  const outcome = loadPlan(house.id, house.plan, { requiredAccess: house.requiredAccess, sourceFiles: withTf ? [{ name: `${house.id}/main.tf`, text: house.tf }] : [] });
  if (!outcome.ok) throw new Error('fixture failed to load');
  return outcome.session;
}

/** The Fix tab with the real reducer, so the tests see the same state changes as the app. */
function Harness({ s, seed, onState }: { s: ScanSession; seed?: (state: State) => State; onState?: (state: State) => void }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => (seed ? seed(initialState(s, null)) : initialState(s, null)));
  onState?.(state);
  return <FixTab session={s} fix={state.fix} dispatch={dispatch} />;
}

const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const approveButton = () => screen.getByTestId('fix-approve') as HTMLButtonElement;
const checkButton = () => screen.getByTestId('fix-check') as HTMLButtonElement;

describe('Fix tab: check before approve', () => {
  const manor = session('manor');

  it('starts with a hint and the fix-all button', () => {
    render(<Harness s={manor} />);
    expect(screen.getByTestId('fix-hint')).toBeTruthy();
    expect(screen.getByTestId('fix-all')).toBeTruthy();
  });

  it('shows the diff and the prefilled, marked suggestion; Approve is off until the fix is checked', () => {
    render(<Harness s={manor} />);
    click('fix-all');
    expect(screen.getByTestId('patch-viewer').getAttribute('data-mode')).toBe('diff');
    expect(screen.getByTestId('patch-viewer').textContent).toContain('--- a/manor/main.tf');
    expect(screen.getByTestId('patch-viewer').textContent).toContain('arn:aws:s3:::manor-app-assets-example');
    const input = within(screen.getByTestId('parameter-resources')).getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('arn:aws:s3:::manor-app-assets-example, arn:aws:s3:::manor-app-assets-example/*');
    expect(screen.getByTestId('parameter-suggested').textContent).toContain('confirm this value');
    expect(approveButton().disabled).toBe(true);
    expect(screen.getByTestId('fix-unchecked')).toBeTruthy();
    expect(checkButton().disabled).toBe(false);
  });

  it('a passing check enables Approve; Approve shows the engine numbers and marks the removed edges', () => {
    let state: State | undefined;
    render(<Harness s={manor} onState={(next) => (state = next)} />);
    click('fix-all');
    click('fix-check');
    expect(approveButton().disabled).toBe(false);
    expect(screen.getByTestId('fix-preview').textContent).toContain('no problems found');
    click('fix-approve');

    const expected = validateFixes(manor.remediation!, proposeFixes(manor.remediation!, { kind: 'fixSet' })).combined;
    const card = within(screen.getByTestId('before-after'));
    expect(card.getByTestId('ba-jewels').textContent).toBe(`${expected.reachability.jewelsBefore.length} before, ${expected.reachability.jewelsAfter.length} after`);
    expect(card.getByTestId('ba-jewels').textContent).toBe('1 before, 0 after');
    expect(card.getByTestId('ba-required').textContent).toBe('intact');
    expect(card.getAllByTestId('ba-path-removed').length).toBe(expected.listedPaths.removed.length);
    expect(card.getAllByTestId('ba-path-removed')[0]!.textContent).toContain('removed');
    expect(state?.fix?.removedEdgeIds).toEqual(expected.edges.removed);
    expect(state?.fix?.removedEdgeIds.length).toBeGreaterThan(0);
  });

  it('editing a value makes the check out of date: Approve is off until the fix is checked again', () => {
    render(<Harness s={manor} />);
    click('fix-all');
    click('fix-check');
    expect(approveButton().disabled).toBe(false);
    const input = within(screen.getByTestId('parameter-resources')).getByRole('textbox');
    // the same two ARNs in the other order: a different patch, so the earlier check does not cover it
    fireEvent.change(input, { target: { value: 'arn:aws:s3:::manor-app-assets-example/*, arn:aws:s3:::manor-app-assets-example' } });
    expect(screen.getByTestId('fix-stale').textContent).toContain('out of date, check again');
    expect(approveButton().disabled).toBe(true);
    click('fix-check');
    expect(approveButton().disabled).toBe(false);
    expect(screen.queryByTestId('fix-stale')).toBeNull();
  });

  it('a rejected value shows the engine error and blocks the check', () => {
    render(<Harness s={manor} />);
    click('fix-all');
    const input = within(screen.getByTestId('parameter-resources')).getByRole('textbox');
    fireEvent.change(input, { target: { value: 'arn:aws:s3:::*' } });
    expect(screen.getByTestId('parameter-error').textContent).toContain('wildcard');
    expect(checkButton().disabled).toBe(true);
    expect(approveButton().disabled).toBe(true);
    expect(screen.getByTestId('patch-viewer').getAttribute('data-mode')).toBe('snippet');
  });

  it('reset clears the fix', () => {
    render(<Harness s={manor} />);
    click('fix-all');
    click('fix-reset');
    expect(screen.getByTestId('fix-hint')).toBeTruthy();
  });
});

describe('Fix tab: flags and warnings come from a current check', () => {
  const asylum = session('asylum');
  const forge = (change: Partial<Validation>) => (state: State): State => {
    const fix = reducer(state, { type: 'fix-start', selection: { kind: 'fixSet' } });
    const plan = proposeFixes(asylum.remediation!, { kind: 'fixSet' });
    const real = validateFixes(asylum.remediation!, plan).combined;
    return reducer(fix, { type: 'fix-check', validation: { ...real, ...change } });
  };

  it('the adds-edge warning is shown and does not disable Approve', () => {
    render(<Harness s={asylum} seed={forge({ warnings: ['adds-edge'] })} />);
    expect(screen.getByTestId('fix-warning-adds-edge')).toBeTruthy();
    expect(approveButton().disabled).toBe(false);
  });

  it('opens-path disables Approve, offers a separate "Approve anyway", and the override is recorded', () => {
    let state: State | undefined;
    render(
      <Harness
        s={asylum}
        onState={(next) => (state = next)}
        seed={forge({ flags: ['opens-path'], status: 'flagged', canApprove: false, reachability: { ...validateFixes(asylum.remediation!, proposeFixes(asylum.remediation!, { kind: 'fixSet' })).combined.reachability, newlyReachable: ['identity:aws_iam_role.worker'] } })}
      />,
    );
    expect(approveButton().disabled).toBe(true);
    expect(screen.getByTestId('fix-flag-opens-path').textContent).toContain('identity:aws_iam_role.worker');
    const anyway = screen.getByTestId('fix-approve-anyway');
    expect(anyway).not.toBe(approveButton());
    expect(document.activeElement).not.toBe(anyway);
    fireEvent.click(anyway);
    expect(state?.fix?.approval).toMatchObject({ approved: true, overridden: true, overriddenFlags: ['opens-path'] });
    expect(screen.getByTestId('fix-approved').textContent).toContain('override');
  });

  it('invalid-patch cannot be overridden', () => {
    render(<Harness s={asylum} seed={forge({ flags: ['invalid-patch'], status: 'flagged', canApprove: false, message: 'boom' })} />);
    expect(approveButton().disabled).toBe(true);
    expect(screen.queryByTestId('fix-approve-anyway')).toBeNull();
    expect(screen.getByTestId('fix-flag-invalid-patch').textContent).toContain('boom');
  });

  it('a check of another plan is not current: "Approve anyway" is not offered either', () => {
    render(<Harness s={asylum} seed={forge({ flags: ['opens-path'], status: 'flagged', planDigest: 'not-this-plan' })} />);
    expect(screen.queryByTestId('fix-approve-anyway')).toBeNull();
    expect(screen.getByTestId('fix-stale')).toBeTruthy();
    expect(approveButton().disabled).toBe(true);
  });
});

describe('Fix tab: residual steps, drafts and downloads', () => {
  it('possessed lab: fix all lists exactly the lb -> ecs step as remaining risk, with planned mitigations', () => {
    const lab = session('possessed-lab');
    render(<Harness s={lab} />);
    click('fix-all');
    const steps = screen.getAllByTestId('residual-step');
    expect(steps).toHaveLength(1);
    expect(within(steps[0]!).getByTestId('residual-key').textContent).toBe('entry:aws_lb.web>compute:aws_ecs_service.legacy>network');
    // monitoring now comes from the detection result: the lb -> ecs step is not logged, so it offers a flow log (no longer a placeholder)
    expect(within(steps[0]!).getByTestId('mitigation-monitoring').textContent).toContain('VPC flow logs');
    expect(within(steps[0]!).getByTestId('mitigation-monitoring').textContent).not.toContain('planned');
    // the decoy mitigation now comes from the decoy suggestion of the step (lantern-traps): a real suggestion, no longer a placeholder
    expect(within(steps[0]!).getByTestId('mitigation-decoy').textContent).toContain('Place a decoy on this route');
    expect(within(steps[0]!).getByTestId('mitigation-decoy').textContent).not.toContain('planned');
    // the CI role's repository and branch have no suggestion: that proposal is a draft that needs values
    expect(checkButton().disabled).toBe(true);
    const repo = within(screen.getByTestId('parameter-repo')).getByRole('textbox');
    const branch = within(screen.getByTestId('parameter-branch')).getByRole('textbox');
    fireEvent.change(repo, { target: { value: 'example-org/example-repo' } });
    fireEvent.change(branch, { target: { value: 'main' } });
    expect(checkButton().disabled).toBe(false);
    click('fix-check');
    click('fix-approve');
    expect(screen.getByTestId('fix-approved').textContent).toContain('not a full fix');
    expect(within(screen.getByTestId('before-after')).getByTestId('ba-required').textContent).toBe('intact');
  });

  it('without a .tf file every fix is a snippet with its reason', () => {
    render(<Harness s={session('asylum', false)} />);
    click('fix-all');
    expect(screen.getByTestId('patch-viewer').getAttribute('data-mode')).toBe('snippet');
    expect(screen.getByTestId('patch-reason').textContent).toContain('No Terraform file');
    expect(screen.getByTestId('patch-viewer').textContent).toContain('apply this to aws_iam_role_policy.fn_escalate in your Terraform');
  });

  it('the downloaded file is the engine patch text', async () => {
    const asylum = session('asylum');
    const blobs: Blob[] = [];
    const anchors: string[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => (blobs.push(blob), 'blob:test'));
    URL.revokeObjectURL = vi.fn();
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      anchors.push(this.download);
    };
    try {
      render(<Harness s={asylum} />);
      fireEvent.click(screen.getByTestId('fix-all'));
      fireEvent.click(screen.getByTestId('fix-download-diff'));
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
    const plan = proposeFixes(asylum.remediation!, { kind: 'fixSet' });
    const expected = renderPatch(asylum.remediation!, plan).diff!.text;
    expect(anchors).toEqual(['remediation-asylum.diff']);
    const read = (blob: Blob): Promise<string> => new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
    expect(await read(blobs[0]!)).toBe(expected);
  });
});

describe('Fix tab: hardening for a step that cannot be closed', () => {
  it('shows IMDSv2 as a diff under the residual runs-as step, not as an approvable fix', () => {
    const manor = session('manor');
    const seed = (state: State): State => reducer(state, { type: 'fix-start', selection: { kind: 'choke', key: 'compute:aws_instance.web>identity:aws_iam_role.web>runs-as' } });
    render(<Harness s={manor} seed={seed} />);
    const step = screen.getByTestId('residual-step');
    expect(within(step).getByTestId('residual-key').textContent).toBe('compute:aws_instance.web>identity:aws_iam_role.web>runs-as');
    expect(within(step).getByTestId('hardening-patch').textContent).toContain('+    http_tokens = "required"');
    expect(within(step).getByTestId('hardening-patch').textContent).toContain('-    http_tokens = "optional"');
    expect(step.textContent).toContain('does not close it');
    expect(screen.queryByTestId('fix-approve')).toBeNull();
    expect(screen.queryByTestId('proposal')).toBeNull();
  });
});

describe('plain text only', () => {
  it('a diff line that looks like markup renders as text', () => {
    render(<PatchViewer mode="diff" text={'--- a/x.tf\n+++ b/x.tf\n@@ -1,1 +1,1 @@\n-a\n+<img src=x onerror=alert(1)>'} />);
    expect(screen.getByTestId('patch-viewer').textContent).toContain('+<img src=x onerror=alert(1)>');
    expect(document.querySelector('img')).toBeNull();
  });

  it('marks changed lines with their +/- characters, not by colour alone', () => {
    render(<PatchViewer mode="diff" text={'--- a/x.tf\n+++ b/x.tf\n@@ -1,2 +1,2 @@\n same\n-old\n+new'} />);
    const changed = [...document.querySelectorAll('[data-changed="true"]')].map((n) => n.textContent);
    expect(changed).toEqual(['-old', '+new']);
  });

  it('BeforeAfterCard writes the numbers it was given', () => {
    const s = session('manor');
    const v = validateFixes(s.remediation!, proposeFixes(s.remediation!, { kind: 'fixSet' })).combined;
    render(<BeforeAfterCard validation={v} label="manor" />);
    expect(screen.getByTestId('ba-sensitivity').textContent).toBe(`${v.exposedSensitivity.before} before, ${v.exposedSensitivity.after} after`);
    expect(screen.getByTestId('ba-mincut').textContent).toBe(`${v.minCut.before} before, ${v.minCut.after} after`);
  });
});

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
});
