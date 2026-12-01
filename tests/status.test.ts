import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import {
  assertValidStatusTransition,
  isValidStatusTransition,
} from "@/lib/status";

describe("lead status transitions", () => {
  it("allows valid forward and re-engagement transitions", () => {
    expect(isValidStatusTransition("new", "contacted")).toBe(true);
    expect(isValidStatusTransition("new", "qualified")).toBe(true);
    expect(isValidStatusTransition("new", "closed_lost")).toBe(true);
    expect(isValidStatusTransition("contacted", "qualified")).toBe(true);
    expect(isValidStatusTransition("contacted", "closed_won")).toBe(true);
    expect(isValidStatusTransition("contacted", "closed_lost")).toBe(true);
    expect(isValidStatusTransition("qualified", "closed_won")).toBe(true);
    expect(isValidStatusTransition("qualified", "closed_lost")).toBe(true);
    expect(isValidStatusTransition("closed_lost", "contacted")).toBe(true);
  });

  it("allows idempotent same-status checks", () => {
    expect(isValidStatusTransition("new", "new")).toBe(true);
    expect(isValidStatusTransition("closed_won", "closed_won")).toBe(true);
  });

  it("rejects invalid transitions with 422 AppError", () => {
    const invalidPairs = [
      ["new", "closed_won"],
      ["contacted", "new"],
      ["qualified", "new"],
      ["qualified", "contacted"],
      ["closed_won", "new"],
      ["closed_won", "contacted"],
      ["closed_won", "closed_lost"],
      ["closed_lost", "closed_won"],
      ["closed_lost", "new"],
    ] as const;

    for (const [current, next] of invalidPairs) {
      expect(isValidStatusTransition(current, next)).toBe(false);
      expect(() => assertValidStatusTransition(current, next)).toThrowError(
        AppError
      );

      try {
        assertValidStatusTransition(current, next);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).status).toBe(422);
        expect((err as AppError).code).toBe("INVALID_STATUS_TRANSITION");
      }
    }
  });
});
