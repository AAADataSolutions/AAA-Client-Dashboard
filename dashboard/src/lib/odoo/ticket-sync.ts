import {
  isOdooConfigured,
  mapDashboardPriorityToOdoo,
  mapDashboardStatusToOdooStage,
  mapOdooStageToDashboardStatus,
  odooCreateTicket,
  odooGetTicket,
  odooSearchCustomer,
  odooUpdateTicket,
} from './client';

function extractCustomerIds(payload: any): number[] {
  if (!payload) return [];
  const ids: number[] = [];
  const pushId = (val: any) => {
    const num = Number(val);
    if (!isNaN(num) && num > 0 && !ids.includes(num)) ids.push(num);
  };

  pushId(payload?.customer_id);
  pushId(payload?.id);
  pushId(payload?.data?.customer_id);
  pushId(payload?.data?.id);

  const lists = [payload?.customers, payload?.results, payload?.data, Array.isArray(payload) ? payload : null];
  for (const list of lists) {
    if (Array.isArray(list)) {
      for (const item of list) {
        pushId(item?.customer_id ?? item?.id);
      }
    }
  }
  return ids;
}

function extractTicketRef(payload: any): string | null {
  if (!payload) return null;
  const candidates = [
    payload?.ticket_ref,
    payload?.data?.ticket_ref,
    payload?.ticket?.ticket_ref,
    payload?.result?.ticket_ref,
    payload?.ref,
    payload?.data?.ref,
    payload?.ticket?.ref,
    payload?.result?.ref,
    payload?.ticket_id,
    payload?.data?.ticket_id,
    payload?.ticket?.ticket_id,
    payload?.id,
    payload?.data?.id,
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== null && String(c).trim() !== '') {
      return String(c).trim();
    }
  }
  return null;
}

async function resolveOdooCustomersForProperty(
  db: any,
  propertyId?: string | null,
  orgPropId?: string | null,
  ignoreCached = false
): Promise<{ customerIds: number[]; property: any }> {
  let prop: any = null;
  if (propertyId) {
    const { data } = await db.from('properties').select('id, name, main_phone, odoo_customer_id').eq('id', propertyId).maybeSingle();
    prop = data;
  } else if (orgPropId) {
    const { data } = await db
      .from('organization_properties')
      .select('property:properties(id, name, main_phone, odoo_customer_id)')
      .eq('id', orgPropId)
      .maybeSingle();
    prop = Array.isArray(data?.property) ? data.property[0] : data?.property;
  }

  // Fallback without odoo_customer_id if migration 34 hasn't been run
  if (!prop && (propertyId || orgPropId)) {
    if (propertyId) {
      const { data } = await db.from('properties').select('id, name, main_phone').eq('id', propertyId).maybeSingle();
      prop = data;
    } else if (orgPropId) {
      const { data } = await db
        .from('organization_properties')
        .select('property:properties(id, name, main_phone)')
        .eq('id', orgPropId)
        .maybeSingle();
      prop = Array.isArray(data?.property) ? data.property[0] : data?.property;
    }
  }

  if (!prop) return { customerIds: [], property: null };
  if (!ignoreCached && prop.odoo_customer_id) {
    return { customerIds: [Number(prop.odoo_customer_id)], property: prop };
  }

  const cleanPhone = String(prop.main_phone || '').replace(/[^0-9]/g, '');
  const allIds: number[] = [];
  const collect = (ids: number[]) => {
    for (const id of ids) {
      if (!allIds.includes(id)) allIds.push(id);
    }
  };

  if (cleanPhone.length >= 7) {
    const resPhone = await odooSearchCustomer({ phone: cleanPhone });
    if (resPhone.success) collect(extractCustomerIds(resPhone.data));
  }
  if (allIds.length === 0 && prop.name) {
    const resName = await odooSearchCustomer({ name: prop.name });
    if (resName.success) collect(extractCustomerIds(resName.data));
  }
  if (allIds.length === 0 && (cleanPhone || prop.name)) {
    const resPost = await odooSearchCustomer({ q: cleanPhone || prop.name });
    if (resPost.success) collect(extractCustomerIds(resPost.data));
  }

  return { customerIds: allIds, property: prop };
}

async function safeUpdateTicketOdooFields(db: any, ticketId: string, fields: Record<string, any>) {
  try {
    await db.from('tickets').update(fields).eq('id', ticketId);
  } catch {
    // non-blocking if migration 34 hasn't been run yet
  }
}

export async function syncNewTicketToOdoo(params: {
  db: any;
  ticketId: string;
  propertyId?: string | null;
  organizationPropertyId?: string | null;
  title: string;
  description: string;
  priority?: string | null;
  category?: string | null;
}): Promise<{ synced: boolean; ticketRef?: string | null; error?: string }> {
  if (!isOdooConfigured()) {
    return { synced: false, error: 'Odoo not configured' };
  }

  try {
    let { customerIds, property } = await resolveOdooCustomersForProperty(
      params.db,
      params.propertyId,
      params.organizationPropertyId,
      false
    );

    if (customerIds.length === 0) {
      const errMsg = `Could not match property "${property?.name || 'Unknown'}" to an Odoo customer.`;
      await safeUpdateTicketOdooFields(params.db, params.ticketId, {
        odoo_sync_status: 'UNMATCHED_CUSTOMER',
        odoo_sync_error: errMsg,
      });
      return { synced: false, error: errMsg };
    }

    const tags = ['OneDashboard'];
    if (params.category) tags.push(params.category);

    // Append signed attachment links (7-day expiry) so Odoo agents can view screenshots
    let enrichedDescription = params.description || params.title;
    try {
      const { data: atts } = await params.db
        .from('ticket_attachments')
        .select('file_name, storage_path')
        .eq('ticket_id', params.ticketId);
      if (Array.isArray(atts) && atts.length > 0 && params.db?.storage) {
        const links: string[] = [];
        for (const a of atts) {
          const cleanPath = String(a.storage_path || '').replace(/^\/+/, '').replace(/^ticket-attachments\//, '');
          if (!cleanPath) continue;
          const { data: signed } = await params.db.storage
            .from('ticket-attachments')
            .createSignedUrl(cleanPath, 60 * 60 * 24 * 7);
          if (signed?.signedUrl) {
            links.push(`- ${a.file_name || 'Attachment'}: ${signed.signedUrl}`);
          }
        }
        if (links.length > 0) {
          enrichedDescription += `\n\n[Dashboard Attachments]\n${links.join('\n')}`;
        }
      }
    } catch {
      // Non-blocking if attachments lookup fails
    }

    const tryCreateWithCandidates = async (candidates: number[]) => {
      let lastErr = 'Odoo ticket creation failed';
      for (const cid of candidates) {
        const res = await odooCreateTicket({
          customer_id: cid,
          title: params.title,
          priority: mapDashboardPriorityToOdoo(params.priority),
          tags,
          description: enrichedDescription,
        });
        if (res.success) {
          return { success: true as const, data: res.data, usedCustomerId: cid };
        }
        lastErr = res.error || lastErr;
        // Only continue trying next candidate if multi-company mismatch
        if (!String(lastErr).toLowerCase().includes('company')) {
          break;
        }
      }
      return { success: false as const, error: lastErr };
    };

    let attempt = await tryCreateWithCandidates(customerIds);

    // If a cached odoo_customer_id failed due to multi-company mismatch, re-search all matching customers
    if (!attempt.success && String(attempt.error).toLowerCase().includes('company')) {
      const fresh = await resolveOdooCustomersForProperty(
        params.db,
        params.propertyId,
        params.organizationPropertyId,
        true
      );
      const remaining = fresh.customerIds.filter((id) => !customerIds.includes(id));
      if (remaining.length > 0) {
        attempt = await tryCreateWithCandidates(remaining);
      }
    }

    if (!attempt.success) {
      await safeUpdateTicketOdooFields(params.db, params.ticketId, {
        odoo_sync_status: 'FAILED',
        odoo_sync_error: attempt.error,
      });
      return { synced: false, error: attempt.error };
    }

    if (property?.id && attempt.usedCustomerId) {
      try {
        await params.db
          .from('properties')
          .update({ odoo_customer_id: attempt.usedCustomerId })
          .eq('id', property.id);
      } catch {
        // non-blocking
      }
    }

    const ticketRef = extractTicketRef(attempt.data);
    if (!ticketRef) {
      const noRefErr = 'Odoo API succeeded but did not return a ticket reference number.';
      await safeUpdateTicketOdooFields(params.db, params.ticketId, {
        odoo_sync_status: 'FAILED',
        odoo_sync_error: noRefErr,
      });
      return { synced: false, error: noRefErr };
    }

    // Verify by reading back from Odoo so we never link to a wrong/already-existing ticket
    try {
      const verifyRes = await odooGetTicket(ticketRef);
      if (verifyRes.success) {
        const verifiedTicket = verifyRes.data?.data || verifyRes.data?.ticket || verifyRes.data;
        const odooTitle = String(verifiedTicket?.title || verifiedTicket?.name || '').trim().toLowerCase();
        const expectedTitle = String(params.title || '').trim().toLowerCase();
        if (odooTitle && expectedTitle && odooTitle !== expectedTitle && !odooTitle.includes(expectedTitle)) {
          const mismatchErr = `Odoo returned #${ticketRef} ("${verifiedTicket?.title || verifiedTicket?.name}"), which does not match "${params.title}". Check ODOO_BASE_URL (staging vs prod).`;
          await safeUpdateTicketOdooFields(params.db, params.ticketId, {
            odoo_sync_status: 'FAILED',
            odoo_sync_error: mismatchErr,
          });
          return { synced: false, error: mismatchErr };
        }
      }
    } catch {
      // Non-blocking if GET verification is temporarily unavailable
    }

    await safeUpdateTicketOdooFields(params.db, params.ticketId, {
      odoo_ticket_ref: ticketRef,
      odoo_sync_status: 'SYNCED',
      odoo_last_synced_at: new Date().toISOString(),
      odoo_sync_error: null,
    });

    return { synced: true, ticketRef };
  } catch (err: any) {
    return { synced: false, error: err?.message || 'Odoo sync error' };
  }
}

export async function syncTicketUpdateToOdoo(params: {
  db: any;
  ticketId: string;
  title?: string;
  priority?: string;
  status?: string;
  logNote?: string;
}) {
  if (!isOdooConfigured()) return { synced: false };

  try {
    const { data: ticket } = await params.db
      .from('tickets')
      .select('id, odoo_ticket_ref')
      .eq('id', params.ticketId)
      .maybeSingle();

    if (!ticket?.odoo_ticket_ref) return { synced: false };

    const updateBody: any = { ticket_ref: ticket.odoo_ticket_ref };
    if (params.title) updateBody.title = params.title;
    if (params.priority) updateBody.priority = mapDashboardPriorityToOdoo(params.priority);
    if (params.status) updateBody.stage = mapDashboardStatusToOdooStage(params.status);
    if (params.logNote) updateBody.log_note = params.logNote;

    const res = await odooUpdateTicket(updateBody);
    await safeUpdateTicketOdooFields(params.db, params.ticketId, {
      odoo_last_synced_at: new Date().toISOString(),
      odoo_sync_error: res.success ? null : (res.error || 'Odoo update failed'),
    });

    return { synced: res.success, error: res.error };
  } catch {
    return { synced: false };
  }
}

export async function pullOdooTicketStatus(params: { db: any; ticketId: string }) {
  if (!isOdooConfigured()) {
    return { success: false, error: 'Odoo API credentials are not configured.' };
  }

  const { data: ticket, error } = await params.db
    .from('tickets')
    .select('*')
    .eq('id', params.ticketId)
    .maybeSingle();

  if (error || !ticket) {
    return { success: false, error: 'Ticket not found.' };
  }

  // If ticket hasn't been pushed to Odoo yet, push it now
  if (!ticket.odoo_ticket_ref) {
    const pushRes = await syncNewTicketToOdoo({
      db: params.db,
      ticketId: ticket.id,
      organizationPropertyId: ticket.organization_property_id,
      title: ticket.subject,
      description: ticket.description || ticket.subject,
      priority: ticket.priority,
    });
    return {
      success: pushRes.synced,
      action: 'CREATED_IN_ODOO',
      ticketRef: pushRes.ticketRef,
      error: pushRes.error,
    };
  }

  const res = await odooGetTicket(ticket.odoo_ticket_ref);
  if (!res.success) {
    return { success: false, error: res.error || 'Failed to read ticket from Odoo.' };
  }

  const odooData = res.data?.data || res.data?.ticket || res.data;
  const stage = odooData?.stage || odooData?.stage_name || odooData?.state;
  const mappedStatus = mapOdooStageToDashboardStatus(stage);

  const updates: Record<string, any> = {
    odoo_last_synced_at: new Date().toISOString(),
    odoo_sync_status: 'SYNCED',
    odoo_sync_error: null,
  };
  if (mappedStatus && mappedStatus !== ticket.status) {
    updates.status = mappedStatus;
    updates.updated_at = new Date().toISOString();
    if (mappedStatus === 'RESOLVED') updates.resolved_at = new Date().toISOString();
    if (mappedStatus === 'CLOSED') updates.closed_at = new Date().toISOString();
  }

  // Pull any replies/notes from Odoo if the endpoint returns a messages/comments/notes array
  let pulledCommentsCount = 0;
  try {
    const rawMessages =
      (Array.isArray(odooData?.messages) && odooData.messages) ||
      (Array.isArray(odooData?.comments) && odooData.comments) ||
      (Array.isArray(odooData?.notes) && odooData.notes) ||
      (Array.isArray(odooData?.log_notes) && odooData.log_notes) ||
      (Array.isArray(odooData?.chatter) && odooData.chatter) ||
      [];

    if (rawMessages.length > 0) {
      const { data: existingComments } = await params.db
        .from('ticket_comments')
        .select('content')
        .eq('ticket_id', ticket.id);
      const existingSet = new Set(
        (existingComments || []).map((c: any) => String(c.content || '').trim())
      );

      for (const msg of rawMessages) {
        const rawBody = String(msg?.body || msg?.content || msg?.note || msg?.message || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!rawBody) continue;
        // Skip notes that originated from OneDashboard
        if (
          rawBody.startsWith('[Support Reply]') ||
          rawBody.startsWith('[Client Reply]') ||
          rawBody.startsWith('[Internal Note]')
        ) {
          continue;
        }
        const authorLabel = msg?.author_name || msg?.author || 'Odoo Support';
        const formatted = `[Odoo - ${authorLabel}]: ${rawBody}`;
        if (existingSet.has(formatted) || existingSet.has(rawBody)) continue;

        const fallbackAuthorId = ticket.assigned_to || ticket.created_by;
        if (!fallbackAuthorId) continue;

        const { error: cErr } = await params.db.from('ticket_comments').insert({
          ticket_id: ticket.id,
          author_id: fallbackAuthorId,
          content: formatted,
          is_internal: Boolean(msg?.is_internal),
          created_at: msg?.created_at || msg?.date || new Date().toISOString(),
        });
        if (!cErr) {
          existingSet.add(formatted);
          pulledCommentsCount++;
          updates.updated_at = new Date().toISOString();
        }
      }
    }
  } catch {
    // Non-blocking if Odoo GET does not return chatter messages
  }

  await params.db.from('tickets').update(updates).eq('id', ticket.id);

  return {
    success: true,
    action: 'PULLED_FROM_ODOO',
    ticketRef: ticket.odoo_ticket_ref,
    odooStage: stage || null,
    mappedStatus: mappedStatus || ticket.status,
    pulledCommentsCount,
  };
}

let lastBatchOdooSyncAt = 0;

export async function syncOpenOdooTickets(params: {
  db: any;
  organizationPropertyIds?: string[];
  force?: boolean;
  limit?: number;
}) {
  if (!isOdooConfigured()) return { syncedCount: 0, skipped: true };

  const now = Date.now();
  if (!params.force && now - lastBatchOdooSyncAt < 60_000) {
    return { syncedCount: 0, throttled: true };
  }
  lastBatchOdooSyncAt = now;

  try {
    let query = params.db
      .from('tickets')
      .select('id, odoo_ticket_ref, status')
      .not('odoo_ticket_ref', 'is', null)
      .neq('status', 'CLOSED')
      .order('updated_at', { ascending: false })
      .limit(params.limit || 10);

    if (params.organizationPropertyIds && params.organizationPropertyIds.length > 0) {
      query = query.in('organization_property_id', params.organizationPropertyIds);
    }

    const { data: openLinked } = await query;
    if (!openLinked || openLinked.length === 0) return { syncedCount: 0 };

    let syncedCount = 0;
    for (const t of openLinked) {
      const r = await pullOdooTicketStatus({ db: params.db, ticketId: t.id });
      if (r.success) syncedCount++;
    }
    return { syncedCount };
  } catch {
    return { syncedCount: 0 };
  }
}
