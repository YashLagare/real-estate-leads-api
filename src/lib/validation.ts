import { z } from "zod";
import { AppError } from "@/lib/errors";
import { normalizeCanadianPhone } from "@/lib/phone";
import {
  CreateLeadInput,
  LEAD_SOURCES,
  LEAD_STATUSES,
  ListLeadsQuery,
  UpdateLeadInput,
} from "@/types/lead";

export const uuidSchema = z.string().uuid("Lead ID must be a valid UUID");

const createLeadSchema = z.object({
  name: z
    .string({ required_error: "name is required" })
    .trim()
    .min(1, "name cannot be empty")
    .max(150, "name must be 150 characters or fewer"),
  phone: z
    .string({ required_error: "phone is required" })
    .trim()
    .min(1, "phone cannot be empty"),
  email: z
    .string()
    .trim()
    .email("email must be a valid email address")
    .max(254, "email must be 254 characters or fewer")
    .transform((val) => val.toLowerCase())
    .nullable()
    .optional(),
  source: z.enum(LEAD_SOURCES, {
    errorMap: () => ({
      message: `source must be one of: ${LEAD_SOURCES.join(", ")}`,
    }),
  }),
  budget: z
    .number({ invalid_type_error: "budget must be a number in CAD" })
    .finite("budget must be a finite number")
    .nonnegative("budget cannot be negative")
    .nullable()
    .optional(),
  looking_for: z
    .string()
    .trim()
    .max(500, "looking_for must be 500 characters or fewer")
    .transform((val) => (val.length === 0 ? null : val))
    .nullable()
    .optional(),
  notes: z
    .string()
    .trim()
    .max(2000, "notes must be 2000 characters or fewer")
    .transform((val) => (val.length === 0 ? null : val))
    .nullable()
    .optional(),
});

const listLeadsQuerySchema = z.object({
  status: z
    .enum(LEAD_STATUSES, {
      errorMap: () => ({
        message: `status must be one of: ${LEAD_STATUSES.join(", ")}`,
      }),
    })
    .optional(),
  source: z
    .enum(LEAD_SOURCES, {
      errorMap: () => ({
        message: `source must be one of: ${LEAD_SOURCES.join(", ")}`,
      }),
    })
    .optional(),
  page: z.coerce
    .number({ invalid_type_error: "page must be an integer" })
    .int("page must be an integer")
    .min(1, "page must be at least 1")
    .default(1),
  limit: z.coerce
    .number({ invalid_type_error: "limit must be an integer" })
    .int("limit must be an integer")
    .min(1, "limit must be at least 1")
    .max(100, "limit cannot exceed 100")
    .default(20),
});

const patchLeadSchema = z
  .object({
    status: z
      .enum(LEAD_STATUSES, {
        errorMap: () => ({
          message: `status must be one of: ${LEAD_STATUSES.join(", ")}`,
        }),
      })
      .optional(),
    note: z
      .string({ invalid_type_error: "note must be a string" })
      .trim()
      .min(1, "note cannot be empty")
      .max(2000, "note must be 2000 characters or fewer")
      .optional(),
  })
  .refine(
    (data) => data.status !== undefined || data.note !== undefined,
    {
      message: "At least one of 'status' or 'note' must be provided",
    }
  );

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
}

export function validateLeadId(id: string): string {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw new AppError(400, "INVALID_ID", "Lead ID must be a valid UUID");
  }
  return result.data;
}

export function validateCreateLeadInput(payload: unknown): CreateLeadInput {
  if (
    payload &&
    typeof payload === "object" &&
    !Array.isArray(payload) &&
    "status" in payload &&
    (payload as Record<string, unknown>).status !== undefined
  ) {
    throw new AppError(
      400,
      "STATUS_READ_ONLY",
      "status is set by the API and cannot be specified when creating a lead"
    );
  }

  const parsed = createLeadSchema.parse(payload);
  const normalizedPhone = normalizeCanadianPhone(parsed.phone);

  return {
    ...parsed,
    phone: normalizedPhone,
  };
}

export function validateListLeadsQuery(searchParams: URLSearchParams): ListLeadsQuery {
  const raw = {
    status: searchParams.get("status") ?? undefined,
    source: searchParams.get("source") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  };

  return listLeadsQuerySchema.parse(raw);
}

export function validatePatchLeadInput(payload: unknown): UpdateLeadInput {
  return patchLeadSchema.parse(payload);
}
