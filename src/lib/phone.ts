import { parsePhoneNumberFromString } from "libphonenumber-js";
import { AppError } from "@/lib/errors";

/**
 * Validates that a phone number is a Canadian number and normalizes it to E.164 (`+1XXXXXXXXXX`).
 */
export function normalizeCanadianPhone(rawPhone: string): string {
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    throw new AppError(
      400,
      "INVALID_PHONE",
      "Phone number is required and must be a valid Canadian number"
    );
  }

  const parsed = parsePhoneNumberFromString(trimmed, "CA");

  if (!parsed || !parsed.isValid() || parsed.country !== "CA") {
    throw new AppError(
      400,
      "INVALID_PHONE",
      "Phone number must be a valid Canadian phone number (e.g., (416) 555-0199 or +1 416 555 0199)"
    );
  }

  return parsed.format("E.164");
}
