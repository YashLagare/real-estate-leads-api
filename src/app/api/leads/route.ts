import { NextResponse } from "next/server";
import { requireApiKey } from "@/lib/auth";
import { errorResponse } from "@/lib/errors";
import {
  parseJsonBody,
  validateCreateLeadInput,
  validateListLeadsQuery,
} from "@/lib/validation";
import { createOrMergeLead, listLeads } from "@/services/leads-service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    requireApiKey(request);
    const body = await parseJsonBody(request);
    const input = validateCreateLeadInput(body);
    const result = await createOrMergeLead(input);

    return NextResponse.json(
      {
        data: result.lead,
        duplicate: result.duplicate,
      },
      { status: result.duplicate ? 200 : 201 }
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    requireApiKey(request);
    const { searchParams } = new URL(request.url);
    const query = validateListLeadsQuery(searchParams);
    const result = await listLeads(query);

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return errorResponse(error);
  }
}
