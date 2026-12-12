import { describe, expect, it } from 'vitest';
import {
  approvalKindOfDrawing,
  chainLocks,
  checkAnswer,
  designPhaseAfterTicks,
  lateTickCheck,
  planRedateAfterPayment,
  checkDesignTick,
  checkMeasurements,
  checkVisit,
  designerLoad,
  designerMinutesLeft,
  designerMinutesDue,
  loadWindowEnd,
  designSteps,
  designWeights,
  drawingsOf,
  dueAndLate,
  formatLength,
  gateIndexFor,
  gateOf,
  lateDays,
  linkedDays,
  nextStep,
  parseLength,
  planStepMove,
  reminderText,
  sideOfReason,
  waitingDays,
  type DrawingDoc,
} from '@/modules/studio-design/rules';
import { DESIGN_SHARE_BP, HAUSPIRE_DESIGN } from '@/modules/studio-design/template';

/** Studio OS Phase 2 (docs/studio-os/PHASE-2-DESIGN.md): the design phase's rules. */

const HAUSPIRE_PAYMENTS = ['Booking advance', 'Design advance', 'Design closure', 'Material procurement', 'Material dispatch', 'Project handover'].map((label) => ({ label }));

describe('linked days', () => {
  it('are the previous step plus its gap, unscaled with no length', () => {
    expect(linkedDays([0, 1, 3, 2], '2026-10-01', null)).toEqual(['2026-10-01', '2026-10-02', '2026-10-05', '2026-10-07']);
  });

  it('scale to the window so the last lands on its end, never going backwards', () => {
    const gaps = HAUSPIRE_DESIGN.map((s) => s.days);
    for (const length of [14, 24, 27, 29]) {
      const days = linkedDays(gaps, '2026-10-01', length);
      expect(days[0]).toBe('2026-10-01');
      expect(days.at(-1)).toBe(new Date(Date.UTC(2026, 9, 1 + length)).toISOString().slice(0, 10));
      expect(days).toEqual([...days].sort());
    }
  });

  it('put every step on the end when no step has a gap', () => {
    expect(linkedDays([0, 0], '2026-10-01', 5)).toEqual(['2026-10-06', '2026-10-06']);
  });
});

describe('building the design steps', () => {
  it('share the DESIGN stage’s 2% exactly, by effort; a client’s step weighs nothing', () => {
    const w = designWeights(HAUSPIRE_DESIGN.map((s) => s.effortMin));
    expect(w.reduce((a, b) => a + b, 0)).toBe(DESIGN_SHARE_BP);
    HAUSPIRE_DESIGN.forEach((s, i) => expect(w[i]! > 0, s.label).toBe(s.effortMin > 0));
    expect(designWeights([0, 0])).toEqual([DESIGN_SHARE_BP / 2, DESIGN_SHARE_BP / 2]);
    expect(designWeights([60, 0, 60])).toEqual([DESIGN_SHARE_BP / 2, 0, DESIGN_SHARE_BP / 2]);
  });

  it('match a gate to the payment stage by its name, or set none', () => {
    expect(gateIndexFor('design advance', HAUSPIRE_PAYMENTS)).toBe(1);
    expect(gateIndexFor('Design Closure', [{ label: 'Design closure 10%' }])).toBe(0);
    expect(gateIndexFor('design advance', [{ label: 'At signing' }])).toBeNull();
    expect(gateIndexFor(null, HAUSPIRE_PAYMENTS)).toBeNull();
  });

  it('carry who, file, gate, days, effort, approval and tasks into the plan, the days exact from the start', () => {
    const steps = designSteps(HAUSPIRE_DESIGN, '2026-10-01', HAUSPIRE_PAYMENTS);
    expect(steps).toHaveLength(26);
    expect(steps.find((s) => s.label === 'First draft (3D)')!.gatePayment).toBe(1);
    expect(steps.find((s) => s.label === 'Site visit with electrician & carpenter')).toMatchObject({ gatePayment: 2, responsible: 'DESIGNER' });
    expect(steps.find((s) => s.label === 'Working drawings final')).toMatchObject({ plannedOn: '2026-10-29', room: 'Design' });
    expect(steps.at(-1)).toMatchObject({ plannedOn: '2026-11-13', room: 'Pre-execution', responsible: 'PM' });
    expect(steps.find((s) => s.label === '2D approval')).toMatchObject({ approvalKind: 'LAYOUT_2D', effortMin: 0, weightBp: 0, plannedOn: '2026-10-03' });
    expect(steps[0]!.tasks).toEqual(['Send the requirement form with the mood board']);
    expect(steps.map((s) => s.sortOrder)).toEqual(steps.map((_, i) => i));
  });

  it('scale a 3 BHK’s days and effort by 20%', () => {
    const two = designSteps(HAUSPIRE_DESIGN, '2026-10-01', HAUSPIRE_PAYMENTS, 2);
    const three = designSteps(HAUSPIRE_DESIGN, '2026-10-01', HAUSPIRE_PAYMENTS, 3);
    const fd = (xs: typeof two) => xs.find((s) => s.label === 'First draft (3D)')!;
    expect(fd(two)).toMatchObject({ gapDays: 4, effortMin: 960 });
    expect(fd(three)).toMatchObject({ gapDays: 5, effortMin: 1152 });
    expect(three.at(-1)!.plannedOn > two.at(-1)!.plannedOn).toBe(true);
  });
});

describe('payment gates', () => {
  const stages = [
    { index: 0, label: 'Booking advance', state: 'paid' as const },
    { index: 1, label: 'Design advance', state: 'due' as const },
    { index: 2, label: 'Design closure', state: 'part' as const },
  ];

  it('lock a step until its payment is recorded in full (recorded is paid: owner, 22 Nov 2026)', () => {
    expect(gateOf(1, stages)).toEqual({ open: false, payment: 'Design advance' });
    expect(gateOf(2, stages)).toEqual({ open: false, payment: 'Design closure' });
    expect(gateOf(0, stages)).toEqual({ open: true });
  });

  it('are open with no gate, no payment stages, or a stage the project does not have', () => {
    expect(gateOf(null, stages)).toEqual({ open: true });
    expect(gateOf(1, null)).toEqual({ open: true });
    expect(gateOf(9, stages)).toEqual({ open: true });
  });
});

describe('steps waiting on a payment (DESIGN-PROCESS-PLAN.md Decision 5)', () => {
  const stages = [
    { index: 0, label: 'Booking advance', state: 'paid' as const },
    { index: 1, label: 'Design advance', state: 'due' as const },
    { index: 2, label: 'Design closure', state: 'later' as const },
  ];
  const st = (gatePayment: number | null, done = false) => ({ gatePayment, done });

  it('the first unpaid gate and every open step after it wait on that payment; done steps never wait', () => {
    expect(chainLocks([st(null, true), st(null), st(1), st(null), st(2), st(null)], stages)).toEqual([null, null, 'Design advance', 'Design advance', 'Design advance', 'Design advance']);
  });

  it('once the design advance is recorded, the steps wait only on the design closure', () => {
    const paid = stages.map((x) => (x.index === 1 ? { ...x, state: 'paid' as const } : x));
    expect(chainLocks([st(1), st(null), st(2), st(null)], paid)).toEqual([null, null, 'Design closure', 'Design closure']);
  });

  it('a step out of scope never waits, and nothing waits without payment stages', () => {
    expect(chainLocks([{ gatePayment: 1, done: false, inScope: false }, st(null)], stages)).toEqual([null, null]);
    expect(chainLocks([st(1), st(null)], null)).toEqual([null, null]);
  });

  it('are neither due nor late', () => {
    expect(dueAndLate([{ plannedOn: '2026-10-01', done: false, inScope: true, lockedBy: 'Design advance' }, { plannedOn: '2026-10-01', done: false, inScope: true }], '2026-10-05')).toEqual({ due: 0, late: 1 });
  });
});

describe('dates after a payment (DESIGN-PROCESS-PLAN.md Decision 5)', () => {
  const paid = [
    { index: 0, label: 'Booking advance', state: 'paid' as const },
    { index: 1, label: 'Design advance', state: 'paid' as const },
    { index: 2, label: 'Design closure', state: 'later' as const },
  ];
  const steps = [
    { id: 'fin2d', plannedOn: '2026-10-03', done: true, inScope: true, gatePayment: null, gapDays: 0 },
    { id: 'fd', plannedOn: '2026-10-07', done: false, inScope: true, gatePayment: 1, gapDays: 4 },
    { id: 'chg', plannedOn: '2026-10-08', done: false, inScope: true, gatePayment: null, gapDays: 1 },
    { id: 'wd', plannedOn: '2026-10-20', done: false, inScope: true, gatePayment: 2, gapDays: 3 },
  ];

  it('a late payment moves the step it opens, and every open step after, to count from the payment', () => {
    expect(planRedateAfterPayment(steps, paid, '2026-10-12')).toEqual({
      stepId: 'fd',
      days: 9,
      moves: [
        { id: 'fd', from: '2026-10-07', to: '2026-10-16' },
        { id: 'chg', from: '2026-10-08', to: '2026-10-17' },
        { id: 'wd', from: '2026-10-20', to: '2026-10-29' },
      ],
    });
  });

  it('an early payment leaves the plan, and a second run moves nothing', () => {
    expect(planRedateAfterPayment(steps, paid, '2026-10-01')).toBeNull();
    const moved = steps.map((x) => (x.id === 'fd' ? { ...x, plannedOn: '2026-10-16' } : x));
    expect(planRedateAfterPayment(moved, paid, '2026-10-12')).toBeNull();
  });

  it('nothing moves while the payment is still not recorded', () => {
    const due = paid.map((x) => (x.index === 1 ? { ...x, state: 'due' as const } : x));
    expect(planRedateAfterPayment(steps, due, '2026-10-12')).toBeNull();
  });
});

describe('ticking a late step (DESIGN-PROCESS-PLAN.md Decision 6)', () => {
  it('needs nothing on time', () => {
    expect(lateTickCheck({ plannedOn: '2026-10-05', responsible: 'DESIGNER' }, '2026-10-05', undefined)).toEqual({ ok: true, delay: null });
  });

  it('asks whose delay a late step is, and files the side (27 Oct 2026: client or ours)', () => {
    expect(lateTickCheck({ plannedOn: '2026-10-01', responsible: 'DESIGNER' }, '2026-10-05', undefined)).toEqual({ ok: false, error: "This step is 4 days late. Say whose delay: the client's or ours." });
    expect(lateTickCheck({ plannedOn: '2026-10-01', responsible: 'DESIGNER' }, '2026-10-05', 'STUDIO_DELAY')).toEqual({ ok: true, delay: { reason: 'STUDIO_DELAY', side: 'STUDIO', days: 4 } });
    expect(lateTickCheck({ plannedOn: '2026-10-01', responsible: 'DESIGNER' }, '2026-10-05', 'CLIENT_DELAY')).toEqual({ ok: true, delay: { reason: 'CLIENT_DELAY', side: 'CLIENT', days: 4 } });
    // An older reason filed before still reads, with its side.
    expect(lateTickCheck({ plannedOn: '2026-10-01', responsible: 'DESIGNER' }, '2026-10-05', 'STUDIO_WORKLOAD')).toEqual({ ok: true, delay: { reason: 'STUDIO_WORKLOAD', side: 'STUDIO', days: 4 } });
  });

  it('a client’s late step is the client’s delay by itself', () => {
    expect(lateTickCheck({ plannedOn: '2026-10-04', responsible: 'CLIENT' }, '2026-10-05', undefined)).toEqual({ ok: true, delay: { reason: 'CLIENT_DELAY', side: 'CLIENT', days: 1 } });
  });
});

describe('the phase after design ticks (DESIGN-PROCESS-PLAN.md Decision 10)', () => {
  const st = (room: string, done: boolean, inScope = true) => ({ room, done, inScope });
  it('every design step done: pre-execution; every pre-execution step done too: execution', () => {
    expect(designPhaseAfterTicks([st('Design', true), st('Design', false), st('Pre-execution', false)])).toBeNull();
    expect(designPhaseAfterTicks([st('Design', true), st('Design', true), st('Pre-execution', false)])).toBe('design.done');
    expect(designPhaseAfterTicks([st('Design', true), st('Pre-execution', true)])).toBe('preexecution.done');
  });
  it('out-of-scope steps do not hold it, and an older plan with no pre-execution waits for the sign-off', () => {
    expect(designPhaseAfterTicks([st('Design', true), st('Design', false, false), st('Pre-execution', false)])).toBe('design.done');
    expect(designPhaseAfterTicks([st('Design', true), st('Design', true)])).toBeNull();
  });
});

describe('approvals in the app tick the client’s step (DESIGN-PROCESS-PLAN.md Decision 4)', () => {
  it('a layout or furniture approval ticks the 2D approval; a 3D the 3D approval; working drawings theirs; a site photo nothing', () => {
    expect(['LAYOUT_2D', 'FURNITURE', 'RENDER_3D', 'WORKING', 'SITE_PHOTO', null].map(approvalKindOfDrawing)).toEqual(['LAYOUT_2D', 'LAYOUT_2D', 'RENDER_3D', 'WORKING', null, null]);
  });
});

describe('ticking a design step', () => {
  const step = { done: false, inScope: true, needsDocument: false, label: 'First draft (FD) meeting' };

  it('is refused while its payment is not recorded, saying which', () => {
    expect(checkDesignTick(step, { open: false, payment: 'Design advance' }, false)).toEqual({
      ok: false,
      error: 'First draft (FD) meeting opens when the Design advance is recorded. Ask accounts to record it.',
    });
  });

  it('needs the file when the step requires one', () => {
    const boq = { ...step, label: 'BOQ', needsDocument: true };
    expect(checkDesignTick(boq, { open: true }, false)).toEqual({ ok: false, error: 'BOQ needs its file. Attach it, then tick.' });
    expect(checkDesignTick(boq, { open: true }, true)).toEqual({ ok: true });
  });

  it('is refused when already ticked or not in scope, and takes an optional sentence', () => {
    expect(checkDesignTick({ ...step, done: true }, { open: true }, false)).toMatchObject({ ok: false });
    expect(checkDesignTick({ ...step, inScope: false }, { open: true }, false)).toMatchObject({ ok: false });
    expect(checkDesignTick(step, { open: true }, false, 'Met at site, client liked option B')).toEqual({ ok: true });
    expect(checkDesignTick(step, { open: true }, false, 'x'.repeat(501))).toMatchObject({ ok: false });
  });

  it('the next step is the first open one in scope', () => {
    expect(nextStep([{ done: true, inScope: true }, { done: false, inScope: false }, { done: false, inScope: true }])).toEqual({ done: false, inScope: true });
    expect(nextStep([{ done: true, inScope: true }])).toBeNull();
  });
});

describe('a late design step', () => {
  const steps = [
    { id: 'a', plannedOn: '2026-10-01', done: true },
    { id: 'b', plannedOn: '2026-10-03', done: false },
    { id: 'c', plannedOn: '2026-10-05', done: true },
    { id: 'd', plannedOn: '2026-10-08', done: false },
  ];

  it('moves with every open step after it by the same days; done steps stay', () => {
    expect(planStepMove(steps, 'b', '2026-10-06')).toEqual({
      ok: true,
      days: 3,
      moves: [
        { id: 'b', from: '2026-10-03', to: '2026-10-06' },
        { id: 'd', from: '2026-10-08', to: '2026-10-11' },
      ],
    });
  });

  it('is refused for a ticked step, the same day or not a day', () => {
    expect(planStepMove(steps, 'a', '2026-10-09')).toMatchObject({ ok: false });
    expect(planStepMove(steps, 'b', '2026-10-03')).toMatchObject({ ok: false });
    expect(planStepMove(steps, 'b', 'soon')).toMatchObject({ ok: false });
    expect(planStepMove(steps, 'zz', '2026-10-09')).toMatchObject({ ok: false });
  });

  it('says whose side the reason is on, and how late an open step is', () => {
    expect(sideOfReason('POSSESSION_LATE')).toBe('CLIENT');
    expect(sideOfReason('DESIGNER_LEAVE')).toBe('STUDIO');
    expect(lateDays({ plannedOn: '2026-10-03', done: false }, '2026-10-07')).toBe(4);
    expect(lateDays({ plannedOn: '2026-10-03', done: true }, '2026-10-07')).toBe(0);
    expect(dueAndLate([{ plannedOn: '2026-10-03', done: false, inScope: true }, { plannedOn: '2026-10-09', done: false, inScope: true }, { plannedOn: '2026-10-30', done: false, inScope: true }], '2026-10-07')).toEqual({ due: 1, late: 1 });
  });
});

describe('drawings and the client’s answers', () => {
  const D = (s: string) => new Date(s);
  const doc = (id: string, more: Partial<DrawingDoc> = {}): DrawingDoc => ({
    id,
    title: '2D layout, Living',
    designKind: 'LAYOUT_2D',
    room: 'Living',
    version: 1,
    supersedesId: null,
    sharedAt: D('2026-10-04T00:00:00Z'),
    deletedAt: null,
    createdAt: D('2026-10-04T00:00:00Z'),
    ...more,
  });

  it('show each drawing once, at its newest version, with the revision count and what was asked for', () => {
    const docs = [doc('r1'), doc('r2', { version: 2, supersedesId: 'r1', sharedAt: D('2026-10-06T00:00:00Z') })];
    const answers = [{ documentId: 'r1', verdict: 'CHANGES' as const, comment: 'Move the TV wall', at: D('2026-10-05T00:00:00Z') }];
    const [d] = drawingsOf(docs, answers);
    expect(d).toMatchObject({ id: 'r2', version: 2, revisions: 1, state: 'waiting', askedFor: 'Move the TV wall', answer: null });
    expect(waitingDays(d!, D('2026-10-10T00:00:00Z'))).toBe(4);
  });

  it('read the latest answer; a draft is a draft; a site photo is just shared; working drawings wait for approval too (24 Oct 2026)', () => {
    const answers = [
      { documentId: 'a', verdict: 'CHANGES' as const, comment: 'Darker', at: D('2026-10-05T00:00:00Z') },
      { documentId: 'a', verdict: 'APPROVED' as const, comment: null, at: D('2026-10-06T00:00:00Z') },
    ];
    const out = drawingsOf([doc('a'), doc('b', { sharedAt: null, room: 'Kitchen' }), doc('c', { designKind: 'SITE_PHOTO', room: 'Bedroom' }), doc('w', { designKind: 'WORKING', room: 'Hall' }), doc('x', { designKind: null })], answers);
    expect(out.map((d) => [d.id, d.state])).toEqual([
      ['c', 'shared'],
      ['w', 'waiting'],
      ['b', 'draft'],
      ['a', 'approved'],
    ]);
  });

  it('may be answered only on the newest shared version asking approval, with words when asking for changes', () => {
    const shared = { id: 'a', designKind: 'RENDER_3D', sharedAt: D('2026-10-04T00:00:00Z'), deletedAt: null };
    expect(checkAnswer(shared, false, 'APPROVED', '')).toEqual({ ok: true, verdict: 'APPROVED', comment: null });
    expect(checkAnswer(shared, false, 'CHANGES', ' ')).toEqual({ ok: false, error: 'Say what you would like changed.' });
    expect(checkAnswer(shared, false, 'CHANGES', 'Warmer lights')).toEqual({ ok: true, verdict: 'CHANGES', comment: 'Warmer lights' });
    expect(checkAnswer(shared, true, 'APPROVED', '')).toMatchObject({ ok: false });
    expect(checkAnswer({ ...shared, sharedAt: null }, false, 'APPROVED', '')).toMatchObject({ ok: false });
    expect(checkAnswer({ ...shared, designKind: 'SITE_PHOTO' }, false, 'APPROVED', '')).toMatchObject({ ok: false });
    expect(checkAnswer({ ...shared, designKind: 'WORKING' }, false, 'APPROVED', '')).toMatchObject({ ok: true });
    expect(checkAnswer(shared, false, 'MAYBE', '')).toMatchObject({ ok: false });
  });

  it('give the designer a reminder line for their own WhatsApp; we send nothing', () => {
    expect(reminderText('Asha', { title: '3D render', room: 'Kitchen' }, 'Hauspire')).toBe(
      'Hi Asha, a gentle reminder: the 3D render for the Kitchen is waiting for your approval in the One Interiors app. Tell us if you would like any changes. — Hauspire',
    );
  });
});

describe('site visits and measurements', () => {
  it('book a visit with a day, a time and what it is for', () => {
    expect(checkVisit({ day: '2026-10-14', time: '11:00', purpose: ' Measurement ' }, '2026-10-12')).toEqual({ ok: true, day: '2026-10-14', time: '11:00', purpose: 'Measurement' });
    expect(checkVisit({ day: '2026-10-14', time: '25:00', purpose: 'x y' }, '2026-10-12')).toMatchObject({ ok: false });
    expect(checkVisit({ day: '2026-02-30', time: '11:00', purpose: 'Visit' }, '2026-10-12')).toMatchObject({ ok: false });
    expect(checkVisit({ day: '2026-10-14', time: '11:00', purpose: '' }, '2026-10-12')).toMatchObject({ ok: false });
  });

  it('read lengths the way site people type them, and say them back in feet and inches', () => {
    expect(parseLength('10.5')).toBe(3200);
    expect(parseLength("10'6")).toBe(3200);
    expect(parseLength('10\' 6"')).toBe(3200);
    expect(parseLength('10 ft 6 in')).toBe(3200);
    expect(parseLength('3200mm')).toBe(3200);
    expect(parseLength('3.2m')).toBe(3200);
    expect(parseLength('')).toBeNull();
    expect(Number.isNaN(parseLength('ten'))).toBe(true);
    expect(Number.isNaN(parseLength("10'13"))).toBe(true);
    expect(formatLength(3200)).toBe('10\' 6"');
    expect(formatLength(3658)).toBe("12'");
    expect(formatLength(null)).toBe('—');
  });

  it('keep a per-room list, skipping empty rows and saying which row is wrong', () => {
    expect(checkMeasurements([{ room: 'Living', length: '15', width: '12', height: '' }, { room: '', length: '', width: '', height: '' }])).toEqual({
      ok: true,
      rows: [{ room: 'Living', lengthMm: 4572, widthMm: 3658, heightMm: null, note: null }],
    });
    expect(checkMeasurements([{ room: 'Living', length: 'big', width: '', height: '' }])).toEqual({ ok: false, error: 'Row 1: type sizes in feet, like 10.5 or 10\'6".' });
    expect(checkMeasurements([{ room: '', length: '10', width: '', height: '' }])).toEqual({ ok: false, error: 'Name the room on row 1.' });
  });
});

describe('a designer’s load', () => {
  // Monday 7 Dec 2026; Monday–Saturday studio: the 30 days to 5 Jan hold 26 working days (208 h).
  const today = '2026-12-07';
  it('adds up only the hours due in the next 30 days (owner, 5 Dec 2026)', () => {
    expect(designerLoad([], today)).toEqual({ open: 0, leftHours: 0, loadHours: 0, capacityHours: 208, pct: 0 });
    expect(
      designerLoad(
        [
          { leftMin: 40 * 60, dueMin: 40 * 60 },
          { leftMin: 80 * 60, dueMin: 12 * 60 },
          { leftMin: 10 * 60, dueMin: 0 },
        ],
        today,
      ),
    ).toEqual({ open: 3, leftHours: 130, loadHours: 52, capacityHours: 208, pct: 25 });
    expect(loadWindowEnd(today)).toBe('2027-01-05');
  });
  it('counts a step when it is planned by the last day of the window, late or waiting on a payment too; not later or undated', () => {
    const step = (plannedOn: string | null, effortMin: number, extra: Record<string, unknown> = {}) => ({ responsible: 'DESIGNER', effortMin, inScope: true, done: false, plannedOn, ...extra });
    const steps = [
      step('2026-11-20', 60), // late: still to do
      step('2026-12-10', 120),
      step('2027-01-05', 30), // the last day
      step('2027-01-06', 240), // after the window
      step(null, 480), // no date
      step('2026-12-12', 90, { lockedBy: 'Design Advance' }), // waiting on a payment: still counts (owner, 5 Dec 2026)
      step('2026-12-12', 45, { done: true }),
      step('2026-12-12', 45, { responsible: 'PM' }),
    ];
    expect(designerMinutesDue(steps, 2, 0, loadWindowEnd(today))).toBe(300);
    expect(designerMinutesLeft(steps, 2, 0)).toBe(60 + 120 + 30 + 240 + 480 + 90);
    // Older steps with no effort: the stand-in hours (78 h for a 2 BHK, none done) shared over the open steps.
    const old = [
      { responsible: null, effortMin: null, inScope: true, done: false, plannedOn: '2026-12-10' },
      { responsible: null, effortMin: null, inScope: true, done: false, plannedOn: '2027-02-10' },
    ];
    expect(designerMinutesDue(old, 2, 0, loadWindowEnd(today))).toBe(39 * 60);
  });
  it('reads the designer’s own open, in-scope steps', () => {
    const steps = [
      { responsible: 'DESIGNER', effortMin: 120, inScope: true, done: false },
      { responsible: 'DESIGNER', effortMin: 60, inScope: true, done: true },
      { responsible: 'DESIGNER', effortMin: 90, inScope: false, done: false },
      { responsible: 'PM', effortMin: 240, inScope: true, done: false },
      { responsible: 'CLIENT', effortMin: 0, inScope: true, done: false },
    ];
    expect(designerMinutesLeft(steps, 2, 30)).toBe(120);
    // Older steps with no effort: the default process's designer hours (78 h for a 2 BHK), less what is done.
    expect(designerMinutesLeft([{ responsible: null, effortMin: null, inScope: true, done: false }], 2, 50)).toBe(39 * 60);
  });
});
