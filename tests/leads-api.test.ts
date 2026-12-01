import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listLeadsRoute, POST as createLeadRoute } from "@/app/api/leads/route";
import {
  GET as getLeadRoute,
  PATCH as patchLeadRoute,
} from "@/app/api/leads/[id]/route";
import { Lead, LeadNote, LeadSource, LeadStatus } from "@/types/lead";

interface StoredLead {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: LeadSource;
  budget: number | null;
  looking_for: string | null;
  status: LeadStatus;
  created_at: string;
  updated_at: string;
}

interface StoredNote extends LeadNote {
  lead_id: string;
}

class InMemorySupabaseMock {
  public leads: StoredLead[] = [];
  public notes: StoredNote[] = [];
  public updateCalls = 0;
  private tick = 0;

  private nextTimestamp(): string {
    this.tick += 1000;
    return new Date(1_760_000_000_000 + this.tick).toISOString();
  }

  async rpc(fnName: string, params: Record<string, unknown>) {
    if (fnName !== "create_or_merge_lead") {
      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    }

    const phone = String(params.p_phone);
    const name = String(params.p_name).trim();
    const email = params.p_email ? String(params.p_email).trim().toLowerCase() : null;
    const source = String(params.p_source) as LeadSource;
    const budget =
      params.p_budget === null || params.p_budget === undefined
        ? null
        : Number(params.p_budget);
    const lookingFor = params.p_looking_for
      ? String(params.p_looking_for).trim()
      : null;
    const initialNote = params.p_initial_note
      ? String(params.p_initial_note).trim()
      : null;

    let lead = this.leads.find((item) => item.phone === phone);
    let created = false;
    const now = this.nextTimestamp();

    if (!lead) {
      created = true;
      lead = {
        id: crypto.randomUUID(),
        name,
        phone,
        email,
        source,
        budget,
        looking_for: lookingFor,
        status: "new",
        created_at: now,
        updated_at: now,
      };
      this.leads.push(lead);

      if (initialNote) {
        this.notes.push({
          id: crypto.randomUUID(),
          lead_id: lead.id,
          content: initialNote,
          created_at: now,
        });
      }
    } else {
      lead.email = lead.email ?? email;
      lead.budget = lead.budget ?? budget;
      lead.looking_for = lead.looking_for ?? lookingFor;
      lead.updated_at = now;

      const auditContent = initialNote
        ? `Duplicate inquiry received from ${source}: ${initialNote}`
        : `Duplicate inquiry received from ${source}`;

      this.notes.push({
        id: crypto.randomUUID(),
        lead_id: lead.id,
        content: auditContent,
        created_at: now,
      });
    }

    const leadNotes = this.notes
      .filter((n) => n.lead_id === lead.id)
      .map(({ id, content, created_at }) => ({ id, content, created_at }));

    return {
      data: {
        created,
        lead: {
          ...lead,
          notes: leadNotes,
        },
      },
      error: null,
    };
  }

  from(table: string) {
    if (table === "leads") {
      return this.createLeadsQueryBuilder();
    }
    if (table === "lead_notes") {
      return this.createNotesQueryBuilder();
    }
    throw new Error(`Unexpected table ${table}`);
  }

  private createNotesQueryBuilder() {
    return {
      insert: async (payload: { lead_id: string; content: string }) => {
        this.notes.push({
          id: crypto.randomUUID(),
          lead_id: payload.lead_id,
          content: payload.content,
          created_at: this.nextTimestamp(),
        });
        return { data: null, error: null };
      },
    };
  }

  private createLeadsQueryBuilder() {
    const filters: Array<(lead: StoredLead) => boolean> = [];
    let rangeBounds: [number, number] | null = null;
    let isSingle = false;
    let pendingUpdate: Partial<StoredLead> | null = null;

    const executeSelect = async () => {
      const matched = this.leads
        .filter((lead) => filters.every((fn) => fn(lead)))
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );

      const total = matched.length;
      const sliced = rangeBounds
        ? matched.slice(rangeBounds[0], rangeBounds[1] + 1)
        : matched;

      const hydrated = sliced.map((lead) => ({
        ...lead,
        lead_notes: this.notes
          .filter((n) => n.lead_id === lead.id)
          .map(({ id, content, created_at }) => ({
            id,
            content,
            created_at,
          })),
      }));

      if (isSingle) {
        return {
          data: hydrated[0] ?? null,
          error: null,
        };
      }

      return {
        data: hydrated,
        count: total,
        error: null,
      };
    };

    const builder = {
      select: () => builder,
      eq: (field: keyof StoredLead, value: unknown) => {
        filters.push((lead) => lead[field] === value);
        if (pendingUpdate) {
          return this.applyUpdate(filters, pendingUpdate);
        }
        return builder;
      },
      order: () => builder,
      range: (from: number, to: number) => {
        rangeBounds = [from, to];
        return builder;
      },
      maybeSingle: () => {
        isSingle = true;
        return executeSelect();
      },
      update: (payload: Partial<StoredLead>) => {
        this.updateCalls += 1;
        pendingUpdate = payload;
        return builder;
      },
      then: (
        onFulfilled?: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) => executeSelect().then(onFulfilled, onRejected),
    };

    return builder;
  }

  private async applyUpdate(
    filters: Array<(lead: StoredLead) => boolean>,
    payload: Partial<StoredLead>
  ) {
    for (const lead of this.leads) {
      if (filters.every((fn) => fn(lead))) {
        Object.assign(lead, payload);
      }
    }
    return { data: null, error: null };
  }
}

let mockDb: InMemorySupabaseMock;

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => mockDb,
}));

const VALID_API_KEY = "test-secret-api-key-12345";

function makeRequest(
  url: string,
  options: {
    method?: string;
    apiKey?: string | null;
    body?: unknown;
    rawBody?: string;
  } = {}
): Request {
  const headers = new Headers();
  if (options.apiKey !== null) {
    headers.set("x-api-key", options.apiKey ?? VALID_API_KEY);
  }
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers.set("content-type", "application/json");
  }

  return new Request(url, {
    method: options.method ?? "GET",
    headers,
    body:
      options.rawBody !== undefined
        ? options.rawBody
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
  });
}

describe("Real Estate Leads API", () => {
  beforeEach(() => {
    mockDb = new InMemorySupabaseMock();
    process.env.API_KEY = VALID_API_KEY;
  });

  describe("authentication", () => {
    it("rejects missing API key across all four lead endpoints", async () => {
      const dummyId = crypto.randomUUID();

      const res1 = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          apiKey: null,
          body: { name: "Jane Doe", phone: "416-555-0199", source: "website" },
        })
      );
      const res2 = await listLeadsRoute(
        makeRequest("http://localhost/api/leads", { apiKey: null })
      );
      const res3 = await getLeadRoute(
        makeRequest(`http://localhost/api/leads/${dummyId}`, { apiKey: null }),
        { params: Promise.resolve({ id: dummyId }) }
      );
      const res4 = await patchLeadRoute(
        makeRequest(`http://localhost/api/leads/${dummyId}`, {
          method: "PATCH",
          apiKey: null,
          body: { status: "contacted" },
        }),
        { params: Promise.resolve({ id: dummyId }) }
      );

      for (const res of [res1, res2, res3, res4]) {
        expect(res.status).toBe(401);
        const json = await res.json();
        expect(json.error.code).toBe("UNAUTHORIZED");
      }
    });

    it("rejects incorrect API keys including different-length keys safely", async () => {
      for (const badKey of ["short", "wrong-key-that-is-much-longer-than-expected"]) {
        const res = await listLeadsRoute(
          makeRequest("http://localhost/api/leads", { apiKey: badKey })
        );
        expect(res.status).toBe(401);
        const json = await res.json();
        expect(json.error.code).toBe("UNAUTHORIZED");
      }
    });
  });

  describe("POST /api/leads & duplicate handling", () => {
    it("creates a new lead with normalized Canadian phone and default status 'new'", async () => {
      const res = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          body: {
            name: "  Alex Mercer  ",
            phone: "(416) 555-0199",
            email: "Alex@Example.com",
            source: "website",
            budget: 950000,
            looking_for: "3-bed detached in Brampton",
            notes: "Pre-approved with TD",
          },
        })
      );

      expect(res.status).toBe(201);
      const json = await res.json();
      expect(json.duplicate).toBe(false);
      expect(json.data.phone).toBe("+14165550199");
      expect(json.data.email).toBe("alex@example.com");
      expect(json.data.status).toBe("new");
      expect(json.data.notes).toHaveLength(1);
      expect(json.data.notes[0].content).toBe("Pre-approved with TD");
    });

    it("merges duplicate phone submissions with 200 OK, fills missing optional fields, and records an audit note", async () => {
      const firstRes = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          body: {
            name: "Samira Patel",
            phone: "905-555-0144",
            source: "facebook",
          },
        })
      );
      expect(firstRes.status).toBe(201);
      const firstJson = await firstRes.json();

      const secondRes = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          body: {
            name: "Samira Patel",
            phone: "+1 (905) 555-0144",
            email: "samira@example.ca",
            source: "instagram",
            budget: 1100000,
            looking_for: "Townhouse in Mississauga",
          },
        })
      );

      expect(secondRes.status).toBe(200);
      const secondJson = await secondRes.json();
      expect(secondJson.duplicate).toBe(true);
      expect(secondJson.data.id).toBe(firstJson.data.id);
      expect(secondJson.data.email).toBe("samira@example.ca");
      expect(secondJson.data.budget).toBe(1100000);
      expect(secondJson.data.looking_for).toBe("Townhouse in Mississauga");
      expect(secondJson.data.notes).toHaveLength(1);
      expect(secondJson.data.notes[0].content).toContain(
        "Duplicate inquiry received from instagram"
      );
    });

    it("rejects invalid phone, non-Canadian phone, invalid email, invalid source, missing fields, and status override", async () => {
      const cases = [
        { name: "Bad Phone", phone: "12345", source: "website" },
        { name: "US Phone", phone: "+1 212 456 7890", source: "website" },
        {
          name: "Bad Email",
          phone: "416-555-0199",
          email: "not-an-email",
          source: "website",
        },
        { name: "Bad Source", phone: "416-555-0199", source: "tiktok" },
        { phone: "416-555-0199", source: "website" },
        { name: "No Phone", source: "website" },
        { name: "Client Status", phone: "416-555-0199", source: "website", status: "qualified" },
      ];

      for (const body of cases) {
        const res = await createLeadRoute(
          makeRequest("http://localhost/api/leads", { method: "POST", body })
        );
        expect(res.status).toBe(400);
      }

      const malformedRes = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          rawBody: "{invalid-json",
        })
      );
      expect(malformedRes.status).toBe(400);
    });
  });

  describe("GET /api/leads (filtering & pagination)", () => {
    it("filters by status and source and enforces pagination boundaries", async () => {
      const seeds = [
        { name: "Lead 1", phone: "416-555-0101", source: "website" },
        { name: "Lead 2", phone: "416-555-0102", source: "instagram" },
        { name: "Lead 3", phone: "416-555-0103", source: "website" },
        { name: "Lead 4", phone: "416-555-0104", source: "referral" },
      ] as const;

      const ids: string[] = [];
      for (const seed of seeds) {
        const res = await createLeadRoute(
          makeRequest("http://localhost/api/leads", { method: "POST", body: seed })
        );
        const json = await res.json();
        ids.push(json.data.id);
      }

      // Move Lead 1 to 'contacted'
      await patchLeadRoute(
        makeRequest(`http://localhost/api/leads/${ids[0]}`, {
          method: "PATCH",
          body: { status: "contacted" },
        }),
        { params: Promise.resolve({ id: ids[0] }) }
      );

      // Filter by status=new & source=website -> only Lead 3 matches
      const filteredRes = await listLeadsRoute(
        makeRequest(
          "http://localhost/api/leads?status=new&source=website&page=1&limit=10"
        )
      );
      expect(filteredRes.status).toBe(200);
      const filteredJson = await filteredRes.json();
      expect(filteredJson.data).toHaveLength(1);
      expect(filteredJson.data[0].name).toBe("Lead 3");
      expect(filteredJson.pagination).toEqual({
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPrevPage: false,
      });

      // Paginate all 4 leads (page=2, limit=2)
      const page2Res = await listLeadsRoute(
        makeRequest("http://localhost/api/leads?page=2&limit=2")
      );
      expect(page2Res.status).toBe(200);
      const page2Json = await page2Res.json();
      expect(page2Json.data).toHaveLength(2);
      expect(page2Json.pagination).toEqual({
        page: 2,
        limit: 2,
        total: 4,
        totalPages: 2,
        hasNextPage: false,
        hasPrevPage: true,
      });

      // Out-of-range page returns empty data cleanly
      const page5Res = await listLeadsRoute(
        makeRequest("http://localhost/api/leads?page=5&limit=2")
      );
      expect(page5Res.status).toBe(200);
      const page5Json = await page5Res.json();
      expect(page5Json.data).toHaveLength(0);
      expect(page5Json.pagination.total).toBe(4);

      // Invalid pagination boundaries
      for (const badQuery of [
        "page=0",
        "limit=0",
        "limit=101",
        "page=abc",
        "status=unknown",
      ]) {
        const badRes = await listLeadsRoute(
          makeRequest(`http://localhost/api/leads?${badQuery}`)
        );
        expect(badRes.status).toBe(400);
      }
    });
  });

  describe("GET /api/leads/:id & PATCH /api/leads/:id", () => {
    it("returns 400 for invalid UUID and 404 for nonexistent lead ID", async () => {
      const badIdRes = await getLeadRoute(
        makeRequest("http://localhost/api/leads/not-a-uuid"),
        { params: Promise.resolve({ id: "not-a-uuid" }) }
      );
      expect(badIdRes.status).toBe(400);

      const missingId = crypto.randomUUID();
      const notFoundGet = await getLeadRoute(
        makeRequest(`http://localhost/api/leads/${missingId}`),
        { params: Promise.resolve({ id: missingId }) }
      );
      expect(notFoundGet.status).toBe(404);

      const notFoundPatch = await patchLeadRoute(
        makeRequest(`http://localhost/api/leads/${missingId}`, {
          method: "PATCH",
          body: { note: "Follow up" },
        }),
        { params: Promise.resolve({ id: missingId }) }
      );
      expect(notFoundPatch.status).toBe(404);
    });

    it("adds a note without changing status and preserves note history", async () => {
      const createRes = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          body: {
            name: "Jordan Lee",
            phone: "647-555-0177",
            source: "phone",
          },
        })
      );
      const { data: created } = await createRes.json();

      const patchRes = await patchLeadRoute(
        makeRequest(`http://localhost/api/leads/${created.id}`, {
          method: "PATCH",
          body: { note: "Left voicemail, will call back tomorrow" },
        }),
        { params: Promise.resolve({ id: created.id }) }
      );

      expect(patchRes.status).toBe(200);
      const { data: updated } = await patchRes.json();
      expect(updated.status).toBe("new");
      expect(updated.notes).toHaveLength(1);
      expect(updated.notes[0].content).toBe(
        "Left voicemail, will call back tomorrow"
      );
      expect(updated.updated_at).not.toBe(created.updated_at);
    });

    it("rejects invalid status transitions with 422 without modifying updated_at", async () => {
      const createRes = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          body: {
            name: "Taylor Brooks",
            phone: "437-555-0188",
            source: "referral",
          },
        })
      );
      const { data: created } = await createRes.json();
      const updatesBefore = mockDb.updateCalls;

      const invalidPatch = await patchLeadRoute(
        makeRequest(`http://localhost/api/leads/${created.id}`, {
          method: "PATCH",
          body: { status: "closed_won", note: "Should not save" },
        }),
        { params: Promise.resolve({ id: created.id }) }
      );

      expect(invalidPatch.status).toBe(422);
      const errorJson = await invalidPatch.json();
      expect(errorJson.error.code).toBe("INVALID_STATUS_TRANSITION");
      expect(mockDb.updateCalls).toBe(updatesBefore);

      const fetchAfter = await getLeadRoute(
        makeRequest(`http://localhost/api/leads/${created.id}`),
        { params: Promise.resolve({ id: created.id }) }
      );
      const { data: unchanged } = await fetchAfter.json();
      expect(unchanged.status).toBe("new");
      expect(unchanged.updated_at).toBe(created.updated_at);
      expect(unchanged.notes).toHaveLength(0);
    });

    it("supports valid multi-step status lifecycle and blocks transitions from closed_won", async () => {
      const createRes = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          body: {
            name: "Morgan Reid",
            phone: "416-555-0155",
            source: "facebook",
          },
        })
      );
      const { data: created } = await createRes.json();

      for (const nextStatus of ["contacted", "qualified", "closed_won"] as const) {
        const res = await patchLeadRoute(
          makeRequest(`http://localhost/api/leads/${created.id}`, {
            method: "PATCH",
            body: { status: nextStatus, note: `Moved to ${nextStatus}` },
          }),
          { params: Promise.resolve({ id: created.id }) }
        );
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.data.status).toBe(nextStatus);
      }

      const terminalRes = await patchLeadRoute(
        makeRequest(`http://localhost/api/leads/${created.id}`, {
          method: "PATCH",
          body: { status: "contacted" },
        }),
        { params: Promise.resolve({ id: created.id }) }
      );
      expect(terminalRes.status).toBe(422);
    });

    it("rejects an empty PATCH body with 400", async () => {
      const createRes = await createLeadRoute(
        makeRequest("http://localhost/api/leads", {
          method: "POST",
          body: {
            name: "Empty Patch",
            phone: "416-555-0166",
            source: "website",
          },
        })
      );
      const { data: created } = await createRes.json();

      const res = await patchLeadRoute(
        makeRequest(`http://localhost/api/leads/${created.id}`, {
          method: "PATCH",
          body: {},
        }),
        { params: Promise.resolve({ id: created.id }) }
      );
      expect(res.status).toBe(400);
    });
  });
});
