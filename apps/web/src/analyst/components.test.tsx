// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DiagnosticsDrawer } from './DiagnosticsDrawer';
import { HOUSES } from './houses';
import { Inspector } from './Inspector';
import { loadPlan, type ScanSession, type UiDiagnostic } from './load';
import { NodeList } from './NodeList';
import { SummaryStrip } from './SummaryStrip';
import { TopBar } from './TopBar';

afterEach(cleanup);

// jsdom has no <dialog> modal support; model open/close and the events the app relies on.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

function session(id: string): ScanSession {
  const house = HOUSES.find((h) => h.id === id)!;
  const outcome = loadPlan(house.id, house.plan);
  if (!outcome.ok) throw new Error('fixture failed to load');
  return outcome.session;
}

describe('TopBar', () => {
  it('lists the three houses with their difficulty and reports a selection', () => {
    const onHouse = vi.fn();
    render(<TopBar houseId="manor" label="manor" busy={false} onHouse={onHouse} onUpload={vi.fn()} />);
    const picker = screen.getByLabelText('Sample cloud') as HTMLSelectElement;
    expect([...picker.options].map((o) => o.text)).toEqual(['manor (easy)', 'asylum (medium)', 'possessed-lab (hard)']);
    fireEvent.change(picker, { target: { value: 'asylum' } });
    expect(onHouse).toHaveBeenCalledWith('asylum');
  });

  it('has a labelled file input that accepts json and shows the source as text', () => {
    const onUpload = vi.fn();
    render(<TopBar houseId={null} label={'<img src=x onerror=alert(1)>.json'} busy={false} onHouse={vi.fn()} onUpload={onUpload} />);
    const input = screen.getByLabelText('Upload plan.json') as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.accept).toContain('.json');
    expect(screen.getByTestId('source-label').textContent).toContain('<img src=x onerror=alert(1)>.json');
    expect(document.querySelector('img')).toBeNull();
    const file = new File(['{}'], 'a.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onUpload).toHaveBeenCalledWith(file);
  });
});

describe('SummaryStrip', () => {
  it('shows engine counts and diagnostics by severity', () => {
    const s = session('possessed-lab');
    const withDiagnostics: ScanSession = {
      ...s,
      diagnostics: [
        { severity: 'error', origin: 'parser', message: 'e' },
        { severity: 'warning', origin: 'parser', message: 'w1' },
        { severity: 'warning', origin: 'build', message: 'w2' },
      ],
    };
    render(<SummaryStrip session={withDiagnostics} onOpenDiagnostics={vi.fn()} />);
    expect(screen.getByTestId('count-nodes').textContent).toBe(String(s.result.meta.nodeCount));
    expect(screen.getByTestId('count-edges').textContent).toBe(String(s.result.meta.edgeCount));
    expect(screen.getByTestId('count-entry-points').textContent).toBe(String(s.entryPoints.size));
    expect(screen.getByTestId('count-crown-jewels').textContent).toBe(String(s.crownJewels.size));
    expect(screen.getByTestId('open-diagnostics').textContent).toContain('1 error, 2 warnings');
  });
});

describe('NodeList', () => {
  it('lists every node, filters by search and type, and selects with a click', () => {
    const s = session('asylum');
    const onSelect = vi.fn();
    render(<NodeList session={s} selection={null} onSelect={onSelect} />);
    expect(screen.getAllByTestId('node-row')).toHaveLength(s.result.graph.nodes.length);

    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'secret' } });
    const rows = screen.getAllByTestId('node-row');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.getAttribute('data-node-id')).toMatch(/^secret:/);

    fireEvent.click(rows[0]!);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'node', id: rows[0]!.getAttribute('data-node-id') });
  });

  it('marks entry points and crown jewels in text', () => {
    const s = session('manor');
    render(<NodeList session={s} selection={null} onSelect={vi.fn()} />);
    expect(screen.getByText('entry point')).toBeTruthy();
    expect(screen.getByText('crown jewel')).toBeTruthy();
  });
});

describe('Inspector', () => {
  const s = session('asylum');
  const entry = [...s.entryPoints][0]!;

  function renderInspector(selection: { kind: 'node' | 'edge'; id: string } | null, tab: 'details' | 'paths' | 'blast' = 'details', onSelect = vi.fn()) {
    return render(<Inspector session={s} selection={selection} tab={tab} onTab={vi.fn()} onSelect={onSelect} onClose={vi.fn()} />);
  }

  it('shows every node field', () => {
    renderInspector({ kind: 'node', id: entry });
    const node = s.result.graph.nodes.find((n) => n.id === entry)!;
    const view = within(screen.getByTestId('node-details'));
    expect(view.getByTestId('details-name').textContent).toBe(node.name);
    expect(view.getByTestId('details-type').textContent).toBe(node.type);
    for (const label of ['ID', 'Subtype', 'Sensitivity', 'Exposure', 'Source', 'Tags', 'Findings']) expect(view.getByText(label)).toBeTruthy();
    expect(view.getByText('Entry point')).toBeTruthy();
    expect(view.getAllByTestId('edge-button').length).toBeGreaterThan(0);
  });

  it('shows every edge field and selects a node from it', () => {
    const edge = s.result.graph.edges[0]!;
    const onSelect = vi.fn();
    renderInspector({ kind: 'edge', id: `${edge.from}|${edge.kind}|${edge.to}` }, 'details', onSelect);
    const view = within(screen.getByTestId('edge-details'));
    for (const label of ['From', 'To', 'Kind', 'Weight', 'Confidence', 'Technique', 'Logged', 'Evidence file']) expect(view.getByText(label)).toBeTruthy();
    expect(view.getByTestId('evidence-statement').textContent).toBe(edge.evidence.statement);
    fireEvent.click(view.getAllByRole('button')[0]!);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'node', id: edge.from });
  });

  it('shows a hint when nothing is selected', () => {
    renderInspector(null);
    expect(screen.getByTestId('details-hint')).toBeTruthy();
  });

  it('placeholders show no data and name the owning spec', () => {
    renderInspector(null, 'paths');
    expect(screen.getByTestId('panel-attack-paths').textContent).toContain('attack-paths spec');
    cleanup();
    renderInspector(null, 'blast');
    expect(screen.getByTestId('panel-blast-radius').textContent).toContain('blast-radius spec');
    expect(screen.queryAllByTestId('node-row')).toHaveLength(0);
  });

  it('renders hostile and redacted-looking strings as text', () => {
    const hostile: ScanSession = {
      ...s,
      result: {
        ...s.result,
        graph: {
          ...s.result.graph,
          nodes: s.result.graph.nodes.map((n) =>
            n.id === entry ? { ...n, name: '<img src=x onerror=alert(1)>', tags: { '<b>k</b>': '<script>alert(1)</script>' }, findings: ['<i>f</i>'] } : n,
          ),
        },
      },
    };
    render(<Inspector session={hostile} selection={{ kind: 'node', id: entry }} tab="details" onTab={vi.fn()} onSelect={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByTestId('details-name').textContent).toBe('<img src=x onerror=alert(1)>');
    expect(document.querySelector('img, script, b, i')).toBeNull();
  });
});

describe('DiagnosticsDrawer', () => {
  const s = session('manor');
  const failure: { label: string; diagnostics: UiDiagnostic[] } = {
    label: 'bad.json',
    diagnostics: [{ severity: 'error', origin: 'parser', message: 'not a Terraform plan', file: 'bad.json' }],
  };

  it('shows the empty state when nothing was reported', () => {
    const clean: ScanSession = { ...s, diagnostics: [], skipped: { unsupported: {}, context: {} } };
    render(<DiagnosticsDrawer open onClose={vi.fn()} session={clean} failure={null} />);
    expect(screen.getByTestId('diagnostics-empty')).toBeTruthy();
  });

  it('lists session diagnostics, skipped types and the failed load', () => {
    const withData: ScanSession = {
      ...s,
      diagnostics: [
        { severity: 'warning', origin: 'parser', message: 'unsupported type', file: 'manor' },
        { severity: 'warning', origin: 'build', message: 'missing target', code: 'MISSING_TARGET', file: 'aws_x.y' },
      ],
      skipped: { unsupported: { aws_unknown_thing: 2 }, context: { aws_vpc: 1 } },
    };
    render(<DiagnosticsDrawer open onClose={vi.fn()} session={withData} failure={failure} />);
    expect(screen.getAllByTestId('diagnostic')).toHaveLength(3);
    expect(screen.getByText(/aws_unknown_thing: 2/)).toBeTruthy();
    expect(screen.getByText(/aws_vpc: 1/)).toBeTruthy();
    expect(screen.getByTestId('diagnostics-failure').textContent).toContain('bad.json');
    expect(screen.getByText(/MISSING_TARGET/)).toBeTruthy();
  });

  it('closes with its Close button', () => {
    const onClose = vi.fn();
    render(<DiagnosticsDrawer open onClose={onClose} session={s} failure={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
