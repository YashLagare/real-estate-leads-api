export const LEAD_SOURCES = [
  "website",
  "instagram",
  "facebook",
  "phone",
  "referral",
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_STATUSES = [
  "new",
  "contacted",
  "qualified",
  "closed_won",
  "closed_lost",
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface LeadNote {
  id: string;
  content: string;
  created_at: string;
}

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: LeadSource;
  budget: number | null;
  looking_for: string | null;
  status: LeadStatus;
  notes: LeadNote[];
  created_at: string;
  updated_at: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface CreateLeadInput {
  name: string;
  phone: string;
  email?: string | null;
  source: LeadSource;
  budget?: number | null;
  looking_for?: string | null;
  notes?: string | null;
}

export interface ListLeadsQuery {
  status?: LeadStatus;
  source?: LeadSource;
  page: number;
  limit: number;
}

export interface UpdateLeadInput {
  status?: LeadStatus;
  note?: string;
}

export interface CreateLeadResult {
  lead: Lead;
  duplicate: boolean;
}

export interface ListLeadsResult {
  data: Lead[];
  pagination: PaginationMeta;
}
