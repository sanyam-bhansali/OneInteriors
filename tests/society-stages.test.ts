import { describe, expect, it } from 'vitest';
import { stageMix, stageMixes, type PipelineStage } from '@/modules/studio-practice/society-stages';

const pipeline: PipelineStage[] = [
  { id: 'new', name: 'New', kind: 'OPEN', colour: 'slate', sortOrder: 0 },
  { id: 'eff', name: 'Effective Lead', kind: 'OPEN', colour: 'teal', sortOrder: 3 },
  { id: 'conv', name: 'Converted', kind: 'WON', colour: 'green', sortOrder: 8 },
  { id: 'done', name: 'Handed over', kind: 'DONE', colour: 'green', sortOrder: 9 },
  { id: 'junk', name: 'Junk', kind: 'LOST', colour: 'rose', sortOrder: 10 },
];

describe('a society’s leads by stage', () => {
  it('counts bookings from won and done stages, lost apart, in pipeline order', () => {
    const m = stageMix(new Map([['junk', 168], ['eff', 52], ['new', 5], ['conv', 2], ['done', 1]]), pipeline);
    expect(m.stages.map((s) => s.name)).toEqual(['New', 'Effective Lead', 'Converted', 'Handed over', 'Junk']);
    expect(m).toMatchObject({ booked: 3, open: 57, lost: 168, total: 228 });
  });

  it('leaves out empty stages and stages the pipeline no longer has', () => {
    const m = stageMix(new Map([['eff', 0], ['gone', 9], ['new', 4]]), pipeline);
    expect(m.stages.map((s) => s.name)).toEqual(['New']);
    expect(m.total).toBe(4);
  });

  it('splits groupBy rows by society and skips leads with none', () => {
    const all = stageMixes(
      [
        { societyId: 'a', stageId: 'conv', n: 1 },
        { societyId: 'a', stageId: 'new', n: 9 },
        { societyId: 'b', stageId: 'junk', n: 3 },
        { societyId: null, stageId: 'new', n: 50 },
      ],
      pipeline,
    );
    expect([...all.keys()].sort()).toEqual(['a', 'b']);
    expect(all.get('a')).toMatchObject({ booked: 1, open: 9, total: 10 });
    expect(all.get('b')).toMatchObject({ booked: 0, lost: 3 });
  });
});

import { goodStageIds } from '@/modules/studio-practice/society-stages';
import { heatFromStages } from '@/modules/studio-practice/society-rules';

/* Hauspire's pipeline as on live, 26 Dec 2026. */
const live: PipelineStage[] = [
  ['New', 'OPEN'], ['Calling 1', 'OPEN'], ['Calling 2', 'OPEN'], ['Calling 3', 'OPEN'], ['Calling 4', 'OPEN'], ['Junk', 'LOST'],
  ['Effective Lead', 'OPEN'], ['Requirement / Floor Plan Pending', 'OPEN'], ['Quotation Pending', 'OPEN'], ['Quotation Shared', 'OPEN'],
  ['Visit Planned', 'OPEN'], ['Office Visit Done', 'OPEN'], ['Revised Quotation Pending', 'OPEN'], ['Finalisation', 'OPEN'],
  ['Converted', 'WON'], ['Future Requirement', 'OPEN'], ['Lost', 'LOST'],
].map(([name, kind], i) => ({ id: name, name, kind: kind as PipelineStage['kind'], colour: 'slate', sortOrder: i, isIntake: i === 0 }));

describe('good leads: Effective Lead to Converted (owner, 26 Dec 2026)', () => {
  it('counts Effective Lead through Converted and Future Requirement, not Calling, Junk or Lost', () => {
    const ids = goodStageIds(live);
    expect([...ids]).toEqual([
      'Effective Lead', 'Requirement / Floor Plan Pending', 'Quotation Pending', 'Quotation Shared', 'Visit Planned',
      'Office Visit Done', 'Revised Quotation Pending', 'Finalisation', 'Converted', 'Future Requirement',
    ]);
  });

  it('a pipeline without Effective Lead counts only won and done', () => {
    expect([...goodStageIds(pipeline.filter((s) => s.id !== 'eff'))]).toEqual(['conv', 'done']);
  });

  it('Anp Universe as on live: 64 good of 336 called', () => {
    const m = stageMix(
      new Map([['New', 5], ['Calling 2', 21], ['Calling 3', 18], ['Calling 4', 61], ['Junk', 168], ['Effective Lead', 52], ['Requirement / Floor Plan Pending', 5], ['Quotation Shared', 1], ['Visit Planned', 5], ['Finalisation', 1], ['Lost', 4]]),
      live,
    );
    expect(m).toMatchObject({ good: 64, reached: 336, lost: 172, total: 341 });
  });
});

describe('Hot, Warm, Cold from the stages', () => {
  it('waits for 5 called', () => expect(heatFromStages({ reached: 4, good: 4, lost: 0 }).heat).toBeNull());
  it('Hot from 25% good', () => expect(heatFromStages({ reached: 100, good: 25, lost: 10 }).heat).toBe('HOT'));
  it('Warm from 10%', () => expect(heatFromStages({ reached: 100, good: 10, lost: 50 }).heat).toBe('WARM'));
  it('Cold under 10%', () => expect(heatFromStages({ reached: 100, good: 9, lost: 10 }).heat).toBe('COLD'));
  it('Cold when three-quarters are junk or lost', () => expect(heatFromStages({ reached: 100, good: 15, lost: 80 }).heat).toBe('COLD'));
  it('a big society with a few good is no longer Hot', () => expect(heatFromStages({ reached: 188, good: 22, lost: 162 }).heat).toBe('COLD'));
});
