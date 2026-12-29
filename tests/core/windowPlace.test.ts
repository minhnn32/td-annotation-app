import { describe, expect, it } from 'vitest';
import { placeOf } from '../../src/main/windowPlace';

const LEFT = { x: 0, y: 0, width: 1920, height: 1040 };
const RIGHT = { x: 1920, y: 0, width: 1280, height: 984 };
const at = (x: number, y: number, width = 1000, height = 700, maximised = false) => JSON.stringify({ x, y, width, height, maximised });
const FIRST = { bounds: null, maximised: true };

describe('placeOf', () => {
  it('is maximised at the first start and when the file says nothing', () => {
    for (const text of [null, '', 'broken', 'null', '{}', at(1, 1, -5), '{"x":"1","y":1,"width":1000,"height":700}']) {
      expect(placeOf(text, [LEFT])).toEqual(FIRST);
    }
  });

  it('is where the window was, on any screen', () => {
    expect(placeOf(at(100, 50), [LEFT, RIGHT])).toEqual({ bounds: { x: 100, y: 50, width: 1000, height: 700 }, maximised: false });
    expect(placeOf(at(2000, 50, 1000, 700, true), [LEFT, RIGHT])).toEqual({ bounds: { x: 2000, y: 50, width: 1000, height: 700 }, maximised: true });
    // Windows puts the invisible frame of a window at the edge outside the screen
    expect(placeOf(at(-7, 0), [LEFT]).bounds).toMatchObject({ x: -7 });
  });

  it('is maximised when that screen is gone or the title cannot be reached', () => {
    for (const text of [at(2000, 50), at(1900, 50), at(-950, 50), at(100, 1030), at(100, -300)]) expect(placeOf(text, [LEFT])).toEqual(FIRST);
  });

  it('is not larger than the screen', () => {
    expect(placeOf(at(1930, 10, 1900, 1030), [LEFT, RIGHT]).bounds).toEqual({ x: 1930, y: 10, width: 1280, height: 984 });
  });
});
