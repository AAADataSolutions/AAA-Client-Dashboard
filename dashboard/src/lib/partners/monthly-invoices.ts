import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { enqueuePartnerInvoiceEmails, PartnerInvoiceQueuePayload } from '@/lib/email/email-queue';
import { computeCircuitPartnerCommissionsForMonth } from '@/lib/partners/circuit-commission';
import crypto from 'crypto';

export interface MonthlyInvoiceResult {
  generated: number;
  skipped: number;
  emailsQueued: number;
  totalPartners: number;
  periodStart: string;
  periodEnd: string;
  invoices: any[];
  errors: string[];
}

const inFlightMonthGenerations = new Map<string, Promise<MonthlyInvoiceResult>>();

/**
 * Automatically computes monthly gross value and generates SUBMITTED partner invoices
 * for all active partners based on their assigned active properties (base + active services)
 * and cash-basis Data Circuit commissions.
 * Serialized per periodStart and protected by DB unique constraint (partner_id, period_start)
 * so duplicate invoices and double emails cannot be sent.
 */
export async function generateMonthlyPartnerInvoices(
  targetDate?: Date,
  options?: { sendEmails?: boolean; waitForEmails?: boolean }
): Promise<MonthlyInvoiceResult> {
  const date = targetDate || new Date();
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const startDate = new Date(Date.UTC(year, month, 1));
  const lockKey = startDate.toISOString().split('T')[0];

  const existingPromise = inFlightMonthGenerations.get(lockKey);
  if (existingPromise) {
    return existingPromise;
  }

  const runPromise = executeMonthlyPartnerInvoices(date, options).finally(() => {
    inFlightMonthGenerations.delete(lockKey);
  });

  inFlightMonthGenerations.set(lockKey, runPromise);
  return runPromise;
}

async function executeMonthlyPartnerInvoices(
  targetDate?: Date,
  options?: { sendEmails?: boolean; waitForEmails?: boolean }
): Promise<MonthlyInvoiceResult> {
  const shouldSendEmails = options?.sendEmails !== false; // default true
  const date = targetDate || new Date();
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth(); // 0-indexed (strictly UTC)

  // Format period_start (YYYY-MM-01) and period_end (Last day of month) in UTC
  const startDate = new Date(Date.UTC(year, month, 1));
  const endDate = new Date(Date.UTC(year, month + 1, 0));

  const periodStart = startDate.toISOString().split('T')[0];
  const periodEnd = endDate.toISOString().split('T')[0];
  const monthCode = `${year}${String(month + 1).padStart(2, '0')}`;

  const adminClient = createAdminClient();
  const supabase = adminClient || (await createClient());

  const result: MonthlyInvoiceResult = {
    generated: 0,
    skipped: 0,
    emailsQueued: 0,
    totalPartners: 0,
    periodStart,
    periodEnd,
    invoices: [],
    errors: [],
  };

  try {
    // 1. Fetch all active partners
    const { data: partners, error: partnersErr } = await supabase
      .from('partners')
      .select('*')
      .eq('status', 'ACTIVE');

    if (partnersErr) {
      result.errors.push(`Failed to fetch partners: ${partnersErr.message}`);
      return result;
    }

    if (!partners || partners.length === 0) {
      return result;
    }

    result.totalPartners = partners.length;

    // 2. Fetch all properties, org assignments, and active services (matching Finances calculator)
    const [propsRes, orgPropsRes, servicesRes] = await Promise.all([
      supabase
        .from('properties')
        .select('id, name, address, city, state, monthly_price, partner_id, partner_commission_override, status, onboarding_date, created_at'),
      supabase
        .from('organization_properties')
        .select('property_id'),
      supabase
        .from('services')
        .select(`
          id,
          status,
          price,
          monthly_price,
          created_at,
          property_links:organization_property_services(
            org_property:organization_properties(property_id)
          )
        `),
    ]);

    if (propsRes.error) {
      result.errors.push(`Failed to fetch properties: ${propsRes.error.message}`);
      return result;
    }

    const allProps = propsRes.data || [];
    const assignedPropIdSet = new Set(
      (orgPropsRes.data || []).map((op: any) => op.property_id).filter(Boolean)
    );

    const servicesByPropId = new Map<string, any[]>();
    (servicesRes.data || []).forEach((s: any) => {
      if (s.status === 'DISCONNECTED' || s.status === 'INACTIVE') return;
      const links = Array.isArray(s.property_links)
        ? s.property_links
        : s.property_links
        ? [s.property_links]
        : [];
      links.forEach((l: any) => {
        const pId = l?.org_property?.property_id;
        if (pId) {
          const list = servicesByPropId.get(pId) || [];
          list.push(s);
          servicesByPropId.set(pId, list);
        }
      });
    });

    // 3. Fetch existing invoices for this billing period to prevent duplicate generation
    const { data: existingInvoices, error: invErr } = await supabase
      .from('partner_invoices')
      .select('id, partner_id, invoice_number, period_start')
      .eq('period_start', periodStart);

    if (invErr) {
      console.warn('Could not query existing invoices:', invErr.message);
    }

    const existingMap = new Set((existingInvoices || []).map((inv: any) => inv.partner_id));
    const periodStartMonth = periodStart.substring(0, 7);
    const emailJobsToQueue: PartnerInvoiceQueuePayload[] = [];

    let allCircuits: any[] = [];
    let allCircuitRevs: any[] = [];
    try {
      const [cRes, rRes] = await Promise.all([
        supabase.from('data_circuits').select('*'),
        supabase.from('data_circuit_monthly_revenues').select('*').eq('month_key', periodStartMonth).eq('revenue_received', true),
      ]);
      allCircuits = cRes.data || [];
      allCircuitRevs = rRes.data || [];
    } catch {
      allCircuits = [];
      allCircuitRevs = [];
    }
    const propsById = new Map<string, any>(allProps.map((p: any) => [p.id, p]));
    const partnersById = new Map<string, any>(partners.map((p: any) => [p.id, p]));
    const allCircuitCommissions = computeCircuitPartnerCommissionsForMonth({
      monthKey: periodStartMonth,
      circuits: allCircuits,
      circuitRevs: allCircuitRevs,
      propsById,
      partnersById,
    });

    // 4. Process each active partner
    for (const partner of partners) {
      try {
        if (existingMap.has(partner.id)) {
          result.skipped++;
          continue;
        }

        // Find all eligible properties assigned to this partner (matching Finances rules)
        const assignedProps = allProps.filter((p: any) => {
          if (p.partner_id !== partner.id) return false;
          if (!assignedPropIdSet.has(p.id)) return false;
          if (p.status !== 'ACTIVE' && p.status !== 'COMPLETED' && p.status !== 'ONBOARDED') return false;
          const propEffectiveDate = p.onboarding_date || p.created_at;
          const propEffectiveMonth = propEffectiveDate ? String(propEffectiveDate).substring(0, 7) : '9999-99';
          return propEffectiveMonth <= periodStartMonth;
        });
        const partnerCircuitItems = allCircuitCommissions.filter((c) => c.partnerId === partner.id);

        // If partner has no assigned properties and no circuit payouts, skip invoice generation
        if (assignedProps.length === 0 && partnerCircuitItems.length === 0) {
          result.skipped++;
          continue;
        }

        // Calculate gross revenue and itemized commission (base property + active services)
        const defaultRate = Number(partner.default_commission_rate || 10);
        let grossRevenue = 0;
        let totalCommission = 0;

        const lineItems: any[] = assignedProps.map((p: any) => {
          const rate =
            p.partner_commission_override !== null &&
            p.partner_commission_override !== undefined &&
            p.partner_commission_override !== ''
              ? Number(p.partner_commission_override)
              : defaultRate;

          const basePrice = Number(p.monthly_price || 0);
          const propServices = (servicesByPropId.get(p.id) || []).reduce((sum: number, s: any) => {
            const sMonth = s.created_at ? String(s.created_at).substring(0, 7) : '9999-99';
            return sMonth <= periodStartMonth ? sum + Number(s.price || s.monthly_price || 0) : sum;
          }, 0);
          const price = Math.round((basePrice + propServices) * 100) / 100;
          const commission = Math.round(price * (rate / 100) * 100) / 100;

          grossRevenue += price;
          totalCommission += commission;

          return {
            stream_type: 'VOICE',
            property_id: p.id,
            property_name: p.name,
            address: [p.address, p.city, p.state].filter(Boolean).join(', '),
            monthly_price: price,
            base_monthly_price: basePrice,
            services_monthly_price: Math.round(propServices * 100) / 100,
            commission_rate: rate,
            commission_amount: commission,
          };
        });

        for (const item of partnerCircuitItems) {
          grossRevenue += item.aaaShare;
          totalCommission += item.commission;
          lineItems.push({
            stream_type: 'DATA_CIRCUIT',
            property_id: item.propertyId,
            property_name: `${item.propertyName} — Data Circuit (${item.carrierName}${item.bandwidth ? ` ${item.bandwidth}` : ''})`,
            address: 'Data Circuit Revenue Share',
            monthly_price: item.aaaShare,
            commission_rate: item.rate,
            commission_amount: item.commission,
          });
        }

        // Generate clean unique invoice number: INV-<PARTNER_SLUG>-<YYYYMM>-<RANDOM>
        const rawSlug = (partner.company_name || partner.name || 'PTR')
          .replace(/[^a-zA-Z0-9]/g, '')
          .substring(0, 5)
          .toUpperCase();
        const randHex = crypto.randomBytes(2).toString('hex').toUpperCase();
        const invoiceNumber = `INV-${rawSlug || 'PTR'}-${monthCode}-${randHex}`;

        const newInvoicePayload = {
          partner_id: partner.id,
          invoice_number: invoiceNumber,
          period_start: periodStart,
          period_end: periodEnd,
          total_properties: assignedProps.length,
          gross_revenue: Math.round(grossRevenue * 100) / 100,
          commission_amount: Math.round(totalCommission * 100) / 100,
          status: 'SUBMITTED',
          line_items: lineItems,
          notes: `Automated monthly gross revenue & commission invoice for ${startDate.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}.`,
        };

        const { data: createdInv, error: insertErr } = await supabase
          .from('partner_invoices')
          .insert(newInvoicePayload)
          .select()
          .single();

        if (insertErr) {
          if (insertErr.code === '23505' || insertErr.message?.includes('duplicate key')) {
            result.skipped++;
          } else {
            result.errors.push(`Failed to create invoice for partner ${partner.name}: ${insertErr.message}`);
          }
        } else if (createdInv) {
          result.generated++;
          result.invoices.push(createdInv);

          if (shouldSendEmails && partner.email) {
            emailJobsToQueue.push({
              invoiceId: createdInv.id,
              invoiceNumber: createdInv.invoice_number,
              periodStart: createdInv.period_start,
              periodEnd: createdInv.period_end,
              status: createdInv.status,
              totalProperties: createdInv.total_properties,
              grossRevenue: Number(createdInv.gross_revenue || 0),
              commissionAmount: Number(createdInv.commission_amount || 0),
              notes: createdInv.notes,
              createdAt: createdInv.created_at,
              partnerId: partner.id,
              partnerName: partner.name,
              partnerEmail: partner.email,
              partnerPhone: partner.phone,
              partnerCompanyName: partner.company_name,
              lineItems: createdInv.line_items || lineItems,
              triggerSource: 'MONTHLY_AUTO',
            });
          }
        }
      } catch (partnerErr: any) {
        result.errors.push(`Error processing partner ${partner.id}: ${partnerErr.message}`);
      }
    }

    // 5. Enqueue newly generated monthly invoices for one-by-one email delivery with PDF
    if (emailJobsToQueue.length > 0) {
      const queueRes = enqueuePartnerInvoiceEmails(emailJobsToQueue);
      result.emailsQueued = queueRes.queuedCount;

      if (options?.waitForEmails) {
        await queueRes.completionPromise;
      }
    }

    return result;
  } catch (err: any) {
    result.errors.push(`Fatal error in generateMonthlyPartnerInvoices: ${err.message}`);
    return result;
  }
}
