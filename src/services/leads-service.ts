import { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";
import { assertValidStatusTransition } from "@/lib/status";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  CreateLeadInput,
  CreateLeadResult,
  Lead,
  LeadNote,
  LeadSource,
  LeadStatus,
  ListLeadsQuery,
  ListLeadsResult,
  UpdateLeadInput,
} from "@/types/lead";

interface RawLeadRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: LeadSource;
  budget: number | string | null;
  looking_for: string | null;
  status: LeadStatus;
  created_at: string;
  updated_at: string;
  lead_notes?: LeadNote[] | null;
  notes?: LeadNote[] | null;
}

interface CreateOrMergeRpcResponse {
  created: boolean;
  lead: RawLeadRow;
}

const LEAD_SELECT_FIELDS =
  "id, name, phone, email, source, budget, looking_for, status, created_at, updated_at, lead_notes(id, content, created_at)";

function mapLeadRow(row: RawLeadRow): Lead {
  const rawNotes = row.notes ?? row.lead_notes ?? [];
  const notes = [...rawNotes].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    source: row.source,
    budget:
      row.budget === null || row.budget === undefined
        ? null
        : Number(row.budget),
    looking_for: row.looking_for,
    status: row.status,
    notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function createOrMergeLead(
  input: CreateLeadInput,
  supabase: SupabaseClient = getSupabaseAdmin()
): Promise<CreateLeadResult> {
  const { data, error } = await supabase.rpc("create_or_merge_lead", {
    p_name: input.name,
    p_phone: input.phone,
    p_email: input.email ?? null,
    p_source: input.source,
    p_budget: input.budget ?? null,
    p_looking_for: input.looking_for ?? null,
    p_initial_note: input.notes ?? null,
  });

  if (error || !data) {
    throw new AppError(
      500,
      "DATABASE_ERROR",
      "Failed to create or merge lead",
      error?.message
    );
  }

  const rpcPayload = data as CreateOrMergeRpcResponse;

  return {
    lead: mapLeadRow(rpcPayload.lead),
    duplicate: !rpcPayload.created,
  };
}

export async function listLeads(
  query: ListLeadsQuery,
  supabase: SupabaseClient = getSupabaseAdmin()
): Promise<ListLeadsResult> {
  const { status, source, page, limit } = query;
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  let builder = supabase
    .from("leads")
    .select(LEAD_SELECT_FIELDS, { count: "exact" })
    .order("created_at", { ascending: false })
    .order("created_at", { referencedTable: "lead_notes", ascending: true })
    .range(from, to);

  if (status) {
    builder = builder.eq("status", status);
  }
  if (source) {
    builder = builder.eq("source", source);
  }

  const { data, count, error } = await builder;

  // PostgREST returns PGRST103 when `page` is past the available result range.
  if (error && error.code === "PGRST103") {
    let countQuery = supabase
      .from("leads")
      .select("id", { count: "exact", head: true });
    if (status) countQuery = countQuery.eq("status", status);
    if (source) countQuery = countQuery.eq("source", source);
    const { count: totalCount } = await countQuery;
    const total = totalCount ?? 0;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      data: [],
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: false,
        hasPrevPage: total > 0 && page > 1,
      },
    };
  }

  if (error) {
    throw new AppError(
      500,
      "DATABASE_ERROR",
      "Failed to fetch leads",
      error.message
    );
  }

  const total = count ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    data: ((data ?? []) as RawLeadRow[]).map(mapLeadRow),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1 && total > 0,
    },
  };
}

export async function getLeadById(
  id: string,
  supabase: SupabaseClient = getSupabaseAdmin()
): Promise<Lead> {
  const { data, error } = await supabase
    .from("leads")
    .select(LEAD_SELECT_FIELDS)
    .eq("id", id)
    .order("created_at", { referencedTable: "lead_notes", ascending: true })
    .maybeSingle();

  if (error) {
    throw new AppError(
      500,
      "DATABASE_ERROR",
      "Failed to fetch lead",
      error.message
    );
  }

  if (!data) {
    throw new AppError(404, "LEAD_NOT_FOUND", `Lead '${id}' was not found`);
  }

  return mapLeadRow(data as RawLeadRow);
}

export async function updateLead(
  id: string,
  input: UpdateLeadInput,
  supabase: SupabaseClient = getSupabaseAdmin()
): Promise<Lead> {
  const existing = await getLeadById(id, supabase);

  if (input.status !== undefined) {
    assertValidStatusTransition(existing.status, input.status);
  }

  const statusChanged =
    input.status !== undefined && input.status !== existing.status;

  if (statusChanged || input.note !== undefined) {
    const updatePayload: { status?: LeadStatus; updated_at: string } = {
      updated_at: new Date().toISOString(),
    };
    if (statusChanged && input.status !== undefined) {
      updatePayload.status = input.status;
    }

    const { error: updateError } = await supabase
      .from("leads")
      .update(updatePayload)
      .eq("id", id);

    if (updateError) {
      throw new AppError(
        500,
        "DATABASE_ERROR",
        "Failed to update lead",
        updateError.message
      );
    }
  }

  if (input.note !== undefined) {
    const { error: noteError } = await supabase.from("lead_notes").insert({
      lead_id: id,
      content: input.note,
    });

    if (noteError) {
      throw new AppError(
        500,
        "DATABASE_ERROR",
        "Failed to add note to lead",
        noteError.message
      );
    }
  }

  return getLeadById(id, supabase);
}
