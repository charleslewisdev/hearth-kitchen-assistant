import { describe, it, expect } from 'vitest';
import { labelsForFood, labelsForTypedLine, type LabelMark } from './label-marks';
import { normalizeFoodName } from './food-name';

const marks: LabelMark[] = [
  { foodId: 'f1', normalizedName: normalizeFoodName('corn syrup'), labels: ['Corn'] },
  { foodId: 'f2', normalizedName: normalizeFoodName('butter'), labels: ['Milk'] },
];

describe('labelsForTypedLine (D80)', () => {
  it('finds a marked food typed with an amount, in any case or number', () => {
    expect(labelsForTypedLine('2 cups Corn Syrup', marks)).toEqual(['Corn']);
    expect(labelsForTypedLine('butter', marks)).toEqual(['Milk']);
  });

  it('finds a marked food named inside a longer name, as whole words', () => {
    expect(labelsForTypedLine('Acme light corn syrup', marks)).toEqual(['Corn']);
  });

  it('does not match part of a word, or an unmarked food', () => {
    expect(labelsForTypedLine('buttermilk', marks)).toEqual([]);
    expect(labelsForTypedLine('cornmeal', marks)).toEqual([]);
    expect(labelsForTypedLine('rice', marks)).toEqual([]);
    expect(labelsForTypedLine('', marks)).toEqual([]);
    expect(labelsForTypedLine('corn syrup', [])).toEqual([]);
  });

  it('stays fast on a long hostile line', () => {
    const line = `${'corn '.repeat(20000)}x`;
    const many = Array.from({ length: 200 }, (_, i) => ({
      foodId: `f${i}`,
      normalizedName: `corn corn corn ${i}`,
      labels: ['Corn'],
    }));
    const start = performance.now();
    labelsForTypedLine(line, many);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('labelsForFood', () => {
  it('gives a known food its marks, and none for another', () => {
    expect(labelsForFood('f2', marks)).toEqual(['Milk']);
    expect(labelsForFood('f9', marks)).toEqual([]);
  });
});
