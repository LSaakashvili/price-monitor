import { describe, expect, it } from "vitest";
import { parseAmount } from "../web/src/lib/format.js";

describe("parseAmount (target price input)", () => {
  it.each([
    ["3500", 3500],
    ["3 500", 3500],
    ["3,500", 3500],
    ["1,234.50", 1234.5],
    ["3500,5", 3500.5],
    ["99.90", 99.9],
    ["12,99", 12.99],
  ])("reads %s as %d", (text, expected) => {
    expect(parseAmount(text)).toBe(expected);
  });

  it.each(["", "abc", "1.2.3", "1,2,3"])("rejects %j", (text) => {
    expect(parseAmount(text)).toBeNaN();
  });
});
