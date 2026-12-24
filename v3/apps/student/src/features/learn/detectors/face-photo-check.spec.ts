import { describe, expect, it } from 'vitest';

import { photoProblem, type FaceLook } from './face-photo-check';

// Measured from a good reference photo on a laptop camera.
const good: FaceLook = {
  light: 220, faces: 1, height: 0.54, left: 0.38, right: 0.72, turn: -1, nod: 9, tilt: 2, eyesClosed: 0.1, lookingSideways: 0.17, lookingDown: 0.05,
};

describe('photoProblem', () => {
  it('accepts a clear face looking at the screen', () => {
    expect(photoProblem(good)).toBeNull();
  });

  it.each<[Partial<FaceLook>, RegExp]>([
    [{ light: 112 }, /too dark/],
    [{ faces: 0 }, /can’t see your face/],
    [{ faces: 2 }, /Only you/],
    [{ height: 0.28 }, /Come closer/],
    [{ height: 0.9 }, /Move back/],
    [{ left: 0.05 }, /middle/],
    [{ right: 0.95 }, /middle/],
    [{ turn: -18 }, /straight towards the screen/],
    [{ tilt: 20 }, /upright/],
    [{ nod: 25 }, /level/],
    [{ eyesClosed: 0.64, lookingDown: 0.8 }, /Open your eyes/],
    [{ lookingSideways: 0.85 }, /Look at the screen/],
    [{ lookingDown: 0.7 }, /Look at the screen/],
  ])('says what to fix for %o', (change, message) => {
    expect(photoProblem({ ...good, ...change })).toMatch(message);
  });
});
