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
