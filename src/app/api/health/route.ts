import { NextResponse } from "next/server";

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    status: "ok",
    service: "real-estate-leads-api",
    timestamp: new Date().toISOString(),
  });
}
