import crypto from "node:crypto";
import { AppError } from "@/lib/errors";

function sha256(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

/**
 * Validates the `x-api-key` header using fixed-length SHA-256 digests and
 * `crypto.timingSafeEqual` so keys of different lengths never throw or leak timing.
 */
export function requireApiKey(request: Request): void {
  const expectedKey = process.env.API_KEY;
  if (!expectedKey) {
    throw new AppError(
      500,
      "SERVER_MISCONFIGURED",
      "API authentication is not configured on the server"
    );
  }

  const providedKey = request.headers.get("x-api-key");
  if (!providedKey) {
    throw new AppError(401, "UNAUTHORIZED", "Missing x-api-key header");
  }

  const providedHash = sha256(providedKey);
  const expectedHash = sha256(expectedKey);

  if (!crypto.timingSafeEqual(providedHash, expectedHash)) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid API key");
  }
}
