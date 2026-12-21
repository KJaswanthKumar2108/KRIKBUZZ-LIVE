import { describe, it, expect } from 'vitest';
import { getBucketForRuns, scorePrediction } from '../../packages/shared/src/index.js';

describe('prediction scoring', () => {
  it('maps runs to the right buckets', () => {
    expect(getBucketForRuns(0)).toBe('0-5');
    expect(getBucketForRuns(5)).toBe('0-5');
    expect(getBucketForRuns(6)).toBe('6-10');
    expect(getBucketForRuns(10)).toBe('6-10');
    expect(getBucketForRuns(11)).toBe('11+');
    expect(getBucketForRuns(24)).toBe('11+');
  });

  it('awards 10 points for exact, 3 for adjacent, 0 for non-adjacent', () => {
    expect(scorePrediction('0-5', 4)).toEqual({
      points: 10,
      isCorrect: true,
      isAdjacent: false,
      actualBucket: '0-5',
    });
    expect(scorePrediction('0-5', 8)).toEqual({
      points: 3,
      isCorrect: false,
      isAdjacent: true,
      actualBucket: '6-10',
    });
    expect(scorePrediction('0-5', 14)).toEqual({
      points: 0,
      isCorrect: false,
      isAdjacent: false,
      actualBucket: '11+',
    });
    expect(scorePrediction('6-10', 12)).toEqual({
      points: 3,
      isCorrect: false,
      isAdjacent: true,
      actualBucket: '11+',
    });
  });
});
