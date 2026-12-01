import { NextResponse } from "next/server";
import { requireApiKey } from "@/lib/auth";
import { errorResponse } from "@/lib/errors";
import {
  parseJsonBody,
  validateLeadId,
  validatePatchLeadInput,
} from "@/lib/validation";
import { getLeadById, updateLead } from "@/services/leads-service";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: Request,
  context: RouteContext
): Promise<NextResponse> {
  try {
    requireApiKey(request);
    const { id } = await context.params;
    const validId = validateLeadId(id);
    const lead = await getLeadById(validId);

    return NextResponse.json({ data: lead }, { status: 200 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: RouteContext
): Promise<NextResponse> {
  try {
    requireApiKey(request);
    const { id } = await context.params;
    const validId = validateLeadId(id);
    const body = await parseJsonBody(request);
    const input = validatePatchLeadInput(body);
    const lead = await updateLead(validId, input);

    return NextResponse.json({ data: lead }, { status: 200 });
  } catch (error) {
    return errorResponse(error);
  }
}
