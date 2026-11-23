import { describe, expect, it } from "vitest";

import {
  mulberry32,
  seededPermutation,
  seededSample,
  seededUnitVector,
  sha256Seed
} from "./prng.js";

describe("mulberry32", () => {
  it("gives its known first values", () => {
    const one = mulberry32(1);
    expect([one(), one(), one(), one()]).toEqual(FIRST_VALUES_SEED_1);
    const two = mulberry32(2);
    expect(two()).toBe(FIRST_VALUE_SEED_2);
  });

  it("is a pure function of its seed", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 1000; i += 1) expect(a()).toBe(b());
  });
});

describe("seeded helpers", () => {
  it("seeds by SHA-256 of the id", () => {
    // sha256("a") = ca978112...: its first four bytes.
    expect(sha256Seed("a")).toBe(0xca978112);
  });

  it("gives a unit vector that depends on the id only", () => {
    const a = seededUnitVector("note-1", 64);
    const b = seededUnitVector("note-1", 64);
    const c = seededUnitVector("note-2", 64);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    let norm = 0;
    for (const value of a) norm += value * value;
    expect(norm).toBeCloseTo(1, 12);
  });

  it("permutes and samples without repeats", () => {
    const permutation = seededPermutation(100, 3);
    expect([...permutation].sort((x, y) => x - y)).toEqual([...Array(100).keys()]);
    const sample = seededSample(100, 10, 3);
    expect(new Set(sample).size).toBe(10);
    expect([...sample]).toEqual([...sample].sort((x, y) => x - y));
  });
});

// The canonical mulberry32 (bryc's reference implementation) gives the same four numbers.
const FIRST_VALUES_SEED_1 = [
  0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741
];
const FIRST_VALUE_SEED_2 = 0.7342509443406016;
