import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { normalizeCanadianPhone } from "@/lib/phone";

describe("normalizeCanadianPhone", () => {
  it("normalizes common Canadian phone formats to E.164", () => {
    expect(normalizeCanadianPhone("(416) 555-0199")).toBe("+14165550199");
    expect(normalizeCanadianPhone("416-555-0123")).toBe("+14165550123");
    expect(normalizeCanadianPhone("+1 905 456 7890")).toBe("+19054567890");
    expect(normalizeCanadianPhone("6472345678")).toBe("+16472345678");
    expect(normalizeCanadianPhone("1-289-555-0100")).toBe("+12895550100");
    expect(normalizeCanadianPhone("416.555.0188")).toBe("+14165550188");
  });

  it("rejects valid US/NANP numbers that are not Canadian", () => {
    expect(() => normalizeCanadianPhone("212-555-0199")).toThrow(AppError);
    expect(() => normalizeCanadianPhone("+1 212 456 7890")).toThrow(AppError);
    expect(() => normalizeCanadianPhone("(310) 555-0144")).toThrow(AppError);
  });

  it("rejects non-North American international numbers", () => {
    expect(() => normalizeCanadianPhone("+44 20 7946 0958")).toThrow(AppError);
  });

  it("rejects empty or malformed phone numbers", () => {
    expect(() => normalizeCanadianPhone("")).toThrow(AppError);
    expect(() => normalizeCanadianPhone("   ")).toThrow(AppError);
    expect(() => normalizeCanadianPhone("416-123-456")).toThrow(AppError);
    expect(() => normalizeCanadianPhone("not-a-phone")).toThrow(AppError);
  });
});
