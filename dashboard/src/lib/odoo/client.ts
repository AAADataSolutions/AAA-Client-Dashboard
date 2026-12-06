export type OdooPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface OdooApiResult<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  httpStatus?: number;
}

// In-memory Bearer token cache for server-side requests
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;

function getOdooConfig() {
  const baseUrl = (process.env.ODOO_BASE_URL || 'https://active-telephones-staging.odoo.com/api/v1')
    .trim()
    .replace(/\/+$/, '');
  const clientId = (process.env.ODOO_CLIENT_ID || '').trim();
  const clientSecret = (process.env.ODOO_CLIENT_SECRET || '').trim();
  const isConfigured = Boolean(baseUrl && clientId && clientSecret);
  return { baseUrl, clientId, clientSecret, isConfigured };
}

export function isOdooConfigured(): boolean {
  return getOdooConfig().isConfigured;
}

export function mapDashboardPriorityToOdoo(priority?: string | null): OdooPriority {
  switch (String(priority || '').toUpperCase()) {
    case 'LOW':
      return 'low';
    case 'HIGH':
      return 'high';
    case 'URGENT':
      return 'urgent';
    default:
      return 'medium';
  }
}

export function mapDashboardStatusToOdooStage(status?: string | null): string {
  switch (String(status || '').toUpperCase()) {
    case 'IN_PROGRESS':
      return 'In Progress';
    case 'WAITING_ON_CLIENT':
      return 'Waiting on Customer';
    case 'RESOLVED':
      return 'Solved';
    case 'CLOSED':
      return 'Closed';
    default:
      return 'New';
  }
}

export function mapOdooStageToDashboardStatus(stage?: string | null): string | null {
  const s = String(stage || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('progress') || s.includes('assigned') || s.includes('working')) return 'IN_PROGRESS';
  if (s.includes('wait') || s.includes('customer') || s.includes('client') || s.includes('pending')) {
    return 'WAITING_ON_CLIENT';
  }
  if (s.includes('solv') || s.includes('resolv') || s.includes('done')) return 'RESOLVED';
  if (s.includes('clos') || s.includes('cancel')) return 'CLOSED';
  if (s.includes('new') || s.includes('open')) return 'OPEN';
  return null;
}

async function fetchOdooToken(forceRefresh = false): Promise<string | null> {
  const { baseUrl, clientId, clientSecret, isConfigured } = getOdooConfig();
  if (!isConfigured) return null;

  if (!forceRefresh && cachedAccessToken && Date.now() < cachedTokenExpiresAt) {
    return cachedAccessToken;
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(`${baseUrl}/auth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Basic ${basicAuth}`,
    },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }),
    cache: 'no-store',
  });

  if (!res.ok) {
    cachedAccessToken = null;
    cachedTokenExpiresAt = 0;
    return null;
  }

  const json = await res.json();
  const token = json?.access_token || json?.data?.access_token || null;
  if (!token) return null;

  const expiresInSec = Number(json?.expires_in || 3600);
  cachedAccessToken = token;
  cachedTokenExpiresAt = Date.now() + Math.max(60, expiresInSec - 60) * 1000;
  return token;
}

async function callOdoo<T = any>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, any> } = {},
  retryOn401 = true
): Promise<OdooApiResult<T>> {
  const { baseUrl, isConfigured } = getOdooConfig();
  if (!isConfigured) {
    return { success: false, error: 'Odoo API credentials are not configured in environment variables.' };
  }

  const token = await fetchOdooToken(false);
  if (!token) {
    return { success: false, error: 'Failed to obtain Odoo OAuth access token.' };
  }

  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const method = options.method || 'GET';

  try {
    const res = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' && options.body ? { body: JSON.stringify(options.body) } : {}),
      cache: 'no-store',
    });

    if (res.status === 401 && retryOn401) {
      await fetchOdooToken(true);
      return callOdoo<T>(path, options, false);
    }

    const rawText = await res.text();
    let json: any = {};
    try {
      json = rawText ? JSON.parse(rawText) : {};
    } catch {
      json = { message: rawText.slice(0, 300) };
    }

    if (!res.ok || json?.success === false || json?.error) {
      return {
        success: false,
        httpStatus: res.status,
        error: json?.message || json?.error_description || json?.error || `Odoo HTTP ${res.status}`,
        data: json,
      };
    }

    return {
      success: true,
      httpStatus: res.status,
      data: json,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Network error contacting Odoo API.',
    };
  }
}

export async function odooSearchCustomer(params: {
  phone?: string;
  name?: string;
  main_line?: string;
  q?: string;
}) {
  if (params.q) {
    return callOdoo('/customers/search', {
      method: 'POST',
      body: { q: params.q, limit: 5 },
    });
  }
  const qs = new URLSearchParams();
  if (params.phone) qs.set('phone', params.phone);
  if (params.name) qs.set('name', params.name);
  if (params.main_line) qs.set('main_line', params.main_line);
  return callOdoo(`/customers/search?${qs.toString()}`, { method: 'GET' });
}

export async function odooGetCustomerById(customerId: number) {
  return callOdoo(`/customers/${customerId}`, { method: 'GET' });
}

export async function odooCreateTicket(params: {
  customer_id: number;
  title: string;
  priority: OdooPriority;
  tags?: string[];
  description: string;
}) {
  return callOdoo('/helpdesk/tickets', {
    method: 'POST',
    body: {
      customer_id: params.customer_id,
      title: params.title,
      priority: params.priority,
      tags: params.tags || [],
      description: params.description,
    },
  });
}

export async function odooGetTicket(ticketRef: string) {
  return callOdoo(`/helpdesk/tickets?ticket_ref=${encodeURIComponent(ticketRef)}`, { method: 'GET' });
}

export async function odooUpdateTicket(params: {
  ticket_ref: string;
  title?: string;
  priority?: OdooPriority;
  stage?: string;
  assigned_to?: string | number | null;
  log_note?: string;
  troubleshooting_source?: string;
  troubleshooting_results?: Record<string, any>;
}) {
  return callOdoo('/helpdesk/tickets/update', {
    method: 'POST',
    body: params,
  });
}
