import { describe, expect, it } from 'vitest';
import { OLD_TO_NEW, switchToTeamList, type SwitchStage } from '@/modules/project/team-list-switch';
import { STEP_TEMPLATE, templateFor } from '@/modules/project/step-template';

/** The older list (11 Oct – 17 Dec 2026), by stage, as running projects have it. */
const OLD: Record<string, string[]> = {
  CIVIL: ['POP, civil, fabrication and electrical work started', 'POP framing', 'POP wiring', 'POP sheets', 'POP lights', 'PVC POP work', 'Fabrication work', 'Civil work'],
  CARPENTRY: [
    'Site inspection of POP and civil work by the designer',
    'Materials delivered from the factory',
    'Material at site: moulding, safety-door jali, ply',
    'Site discussion and carpentry started',
    'Hardware stage 1 ordered (tandems, channels, folding mechanisms)',
    'CNC work and PU material ordered',
    'Carcass complete with hardware',
    'Shutters measured and ordered',
    'Hardware stage 2 ordered (hinges, handles, push magnets, hydraulics)',
    'Handles, knobs and locks ordered',
    'Site inspection at carcass stage by the designer',
    'Name plate ordered',
    'Temple acrylic and small items ordered',
    'Manual carpentry work complete',
    'Painting putty started',
    'Shutters delivered',
    'Hardware stage 2 delivered',
    'Profile door, mirror, headboard and wallpaper ordered',
    'Handles and locks installed',
    'Site inspection at shutter stage by the designer',
    'Safety door installed',
    'Carpentry complete and site cleaned',
    'Project closure',
  ],
  FINISH: ['Profile door and mirror installed', 'Painting started', 'Painting complete', 'Cleaning started', 'Cleaning complete', 'Name plate installed'],
  HANDOVER: ['Headboard and wallpaper installed', 'Snags listed', 'Snag list closed', 'Site inspection by the designer', 'Final inspection with the client', 'Final snags closed', 'Provisional handover'],
};

const T1 = new Date('2026-12-02T10:00:00Z');
const T2 = new Date('2026-12-05T10:00:00Z');

/** A project on the older list: civil all ticked; carpentry ticked up to the carcass. */
function project(extra: { label: string; stage: string }[] = []): SwitchStage[] {
  const kinds = ['CIVIL', 'CARPENTRY', 'FINISH', 'HANDOVER'] as const;
  return kinds.map((kind, k) => {
    const labels = [...OLD[kind]!, ...extra.filter((e) => e.stage === kind).map((e) => e.label)];
    return {
      id: kind,
      kind,
      plannedStart: `2027-0${k + 1}-01`,
      plannedEnd: `2027-0${k + 1}-28`,
      actualEnd: kind === 'CIVIL' ? T1 : null,
      items: labels.map((label, i) => ({
        id: `${kind}-${i}`,
        label,
        room: 'Old group',
        sortOrder: i,
        inScope: true,
        plannedOn: `2027-0${k + 1}-${String(i + 1).padStart(2, '0')}`,
        doneAt: kind === 'CIVIL' ? T1 : kind === 'CARPENTRY' && i <= 6 ? T2 : null,
      })),
    };
  });
}

describe('moving a running project onto the team’s list (owner, 18 Dec 2026)', () => {
  it('every older step has a place or is named as having none; every place is a step on the new list', () => {
    const old = Object.values(OLD).flat().map((l) => l.toLowerCase());
    for (const l of old) expect(l in OLD_TO_NEW, l).toBe(true);
    const names = new Set(STEP_TEMPLATE.map((s) => s.label));
    for (const to of Object.values(OLD_TO_NEW)) if (to) expect(names.has(to), to).toBe(true);
    const targets = Object.values(OLD_TO_NEW).filter(Boolean);
    expect(new Set(targets).size).toBe(targets.length);
  });

  it('renames in place (ticks kept), adds the new steps, and ends with the team’s list in order', () => {
    const plan = switchToTeamList(project())!;
    // Each stage ends up with exactly the template's steps, in order.
    for (const kind of ['CIVIL', 'CARPENTRY', 'FINISH', 'HANDOVER'] as const) {
      const rows = [
        ...plan.updates.filter((u) => u.stageId === kind && u.inScope).map((u) => ({ label: u.label, n: u.sortOrder })),
        ...plan.creates.filter((c) => c.stageId === kind).map((c) => ({ label: c.label, n: c.sortOrder })),
      ].sort((a, b) => a.n - b.n);
      expect(rows.map((r) => r.label), kind).toEqual(templateFor(kind).map((t) => t.label));
    }
    // The designer's POP inspection moves from carpentry to civil, with its tick.
    const insp = plan.updates.find((u) => u.id === 'CARPENTRY-0')!;
    expect(insp).toMatchObject({ stageId: 'CIVIL', label: 'Quality inspection of POP and civil work', customerMilestone: true });
    // The old project closure is the final payment closure now.
    expect(plan.updates.find((u) => u.label === 'Final payment closure')!.id).toBe('CARPENTRY-22');
  });

  it('marks a new step done when work after it is ticked or its stage is done; otherwise open, on its neighbour’s day', () => {
    const plan = switchToTeamList(project())!;
    const made = (l: string) => plan.creates.find((c) => c.label === l)!;
    // Civil was done: the new POP material step is done at the stage's end.
    expect(made('POP material procurement').doneAt).toEqual(T1);
    // Carpentry ticked up to the carcass: the new manual-work steps before it are done then.
    expect(made('Manual work material procurement').doneAt).toEqual(T2);
    // After the last tick: open, on the next old step's day.
    const ins = made('Shutter installation');
    expect(ins.doneAt).toBeNull();
    expect(ins.plannedOn).toBe('2027-02-19'); // the day of "Handles and locks installed", now "Handles and knobs installation"
    expect(made('Final handover with warranty certificate').doneAt).toBeNull();
  });

  it('re-dates the open steps of each stage in the new order, inside the stage, and keeps ticked steps’ days', () => {
    const p = project();
    const plan = switchToTeamList(p)!;
    const old = new Map(p.flatMap((s) => s.items).map((i) => [i.id, i]));
    for (const stage of p) {
      const rows = [
        ...plan.updates.filter((u) => u.stageId === stage.id && u.weightBp >= 0).map((u) => ({ n: u.sortOrder, done: !!old.get(u.id)!.doneAt, day: u.plannedOn ?? old.get(u.id)!.plannedOn! })),
        ...plan.creates.filter((c) => c.stageId === stage.id).map((c) => ({ n: c.sortOrder, done: !!c.doneAt, day: c.plannedOn! })),
      ].sort((a, b) => a.n - b.n);
      const open = rows.filter((r) => !r.done).map((r) => r.day);
      expect(open, stage.kind).toEqual([...open].sort());
      for (const d of open) expect(d >= stage.plannedStart && d <= stage.plannedEnd, `${stage.kind} ${d}`).toBe(true);
    }
    // The old project closure (carpentry, 23 Feb) is now in the handover stage, in April.
    const closure = plan.updates.find((u) => u.label === 'Final payment closure')!;
    expect(closure.stageId).toBe('HANDOVER');
    expect(closure.plannedOn! >= '2027-04-01').toBe(true);
    // A ticked step keeps its day.
    expect(plan.updates.find((u) => u.label === 'POP framing')!.plannedOn).toBeUndefined();
  });

  it('removes an open step with no place, keeps a ticked one out of scope, and keeps the studio’s own', () => {
    const p = project([{ stage: 'CARPENTRY', label: 'On site carpentry complexity' }]);
    // Tick an old step that has no place in the new list.
    p[1] = { ...p[1]!, items: p[1]!.items.map((i) => (i.label === 'Handles, knobs and locks ordered' ? { ...i, doneAt: T2 } : i)) };
    const plan = switchToTeamList(p)!;
    const id = (l: string) => p.flatMap((s) => s.items).find((i) => i.label === l)!.id;
    expect(plan.keptOut).toEqual([id('Handles, knobs and locks ordered')]);
    expect(plan.updates.find((u) => u.id === id('Handles, knobs and locks ordered'))).toMatchObject({ inScope: false, weightBp: -1 });
    expect(plan.deletes).toContain(id('Temple acrylic and small items ordered'));
    expect(plan.deletes).toContain(id('Headboard and wallpaper installed'));
    expect(plan.own).toEqual([id('On site carpentry complexity')]);
    expect(plan.updates.find((u) => u.id === id('On site carpentry complexity'))).toMatchObject({ label: 'On site carpentry complexity', weightBp: -1, inScope: true });
  });

  it('leaves a project on the team’s list alone, so running it twice changes nothing', () => {
    const stages: SwitchStage[] = [
      { id: 'H', kind: 'HANDOVER', plannedStart: '2027-04-01', plannedEnd: '2027-04-28', actualEnd: null, items: [{ id: 'x', label: 'Final handover with warranty certificate', room: 'Stage 3', sortOrder: 0, inScope: true, plannedOn: null, doneAt: null }] },
    ];
    expect(switchToTeamList(stages)).toBeNull();
    expect(switchToTeamList([{ id: 'D', kind: 'DESIGN', plannedStart: '2027-01-01', plannedEnd: '2027-01-01', actualEnd: null, items: [] }])).toBeNull();
  });
});
