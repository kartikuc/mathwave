import { describe, it, expect } from 'vitest';
import { compile, validate } from '../src/math/parser';
const ev = (s: string, x = 0.7, p: Record<string, number> = {}) => compile(s, ['x'], p).eval1(x);
describe('parser', () => {
  it('basic', () => {
    expect(ev('sin(x)')).toBeCloseTo(Math.sin(0.7));
    expect(ev('sin(x) + 0.5sin(3x)')).toBeCloseTo(Math.sin(0.7) + 0.5 * Math.sin(2.1));
    expect(ev('exp(-0.1*x)sin(10x)')).toBeCloseTo(Math.exp(-0.07) * Math.sin(7));
    expect(ev('sin(x*x)')).toBeCloseTo(Math.sin(0.49));
    expect(ev('sin(x) * cos(3*x)')).toBeCloseTo(Math.sin(0.7) * Math.cos(2.1));
    expect(ev('tanh(x)')).toBeCloseTo(Math.tanh(0.7));
    expect(ev('-x^2')).toBeCloseTo(-0.49);
    expect(ev('2^3^2')).toBe(512);
    expect(ev('2pi')).toBeCloseTo(2 * Math.PI);
    expect(ev('|x - 2|')).toBeCloseTo(1.3);
    expect(ev('3!')).toBe(6);
    expect(ev('x > 0.5')).toBe(1);
    expect(ev('3(x+1)')).toBeCloseTo(5.1);
    expect(ev('x(x+1)')).toBeCloseTo(0.7 * 1.7);
  });
  it('params', () => {
    const c = compile('a*sin(b*x)', ['x'], { a: 2, b: 3 });
    expect(c.params).toEqual(['a', 'b']);
    expect(c.eval1(0.7)).toBeCloseTo(2 * Math.sin(2.1));
  });
  it('errors', () => {
    expect(validate('sin(')).toBeTruthy();
    expect(validate('sin x')).toBeTruthy();
    expect(validate('alert(1)')).toBeTruthy();
    expect(validate('x +* 2')).toBeTruthy();
    expect(validate('constructor')).toBeNull(); // treated as a plain parameter, harmless
  });
});
