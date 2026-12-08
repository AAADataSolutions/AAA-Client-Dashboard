import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/audit/logger';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    const { data: prop, error } = await supabase
      .from('properties')
      .select(`
        *,
        org_links:organization_properties(
          id,
          status,
          organization:organizations(id, name, email, phone),
          onboardings(id, status, target_date),
          services_links:organization_property_services(id, service_id)
        )
      `)
      .eq('id', id)
      .single();

    if (error) {
      const { data: simpleProp, error: sErr } = await supabase
        .from('properties')
        .select('*')
        .eq('id', id)
        .single();

      if (sErr) {
        return NextResponse.json({ success: false, error: sErr.message }, { status: 404 });
      }

      return NextResponse.json({ success: true, data: simpleProp });
    }

    return NextResponse.json({ success: true, data: prop });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const adminClient = createAdminClient();
    const db = adminClient || supabase;
    const body = await request.json();

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (body.name !== undefined) updatePayload.name = body.name.trim();
    if (body.address !== undefined) updatePayload.address = body.address.trim();
    if (body.city !== undefined) updatePayload.city = body.city.trim();
    if (body.state !== undefined) updatePayload.state = body.state.trim();
    if (body.zip_code !== undefined) updatePayload.zip_code = body.zip_code.trim();
    if (body.country !== undefined) updatePayload.country = body.country.trim();
    if (body.main_phone !== undefined) updatePayload.main_phone = body.main_phone ? body.main_phone.trim() : null;
    if (body.fax !== undefined) updatePayload.fax = body.fax ? body.fax.trim() : null;
    if (body.contact_person_name !== undefined) updatePayload.contact_person_name = body.contact_person_name ? body.contact_person_name.trim() : null;
    if (body.contact_person_email !== undefined) updatePayload.contact_person_email = body.contact_person_email ? body.contact_person_email.trim() : null;
    if (body.general_manager_name !== undefined) updatePayload.general_manager_name = body.general_manager_name ? body.general_manager_name.trim() : null;
    if (body.general_manager_phone !== undefined) updatePayload.general_manager_phone = body.general_manager_phone ? body.general_manager_phone.trim() : null;
    if (body.general_manager_email !== undefined) updatePayload.general_manager_email = body.general_manager_email ? body.general_manager_email.trim() : null;
    if (body.base_price !== undefined) {
      updatePayload.base_price = body.base_price === null || body.base_price === '' ? 0 : Math.max(0, Number(body.base_price));
    }
    if (body.monthly_price !== undefined) {
      updatePayload.monthly_price = body.monthly_price === null || body.monthly_price === '' ? null : Number(body.monthly_price);
      if (body.base_price === undefined) {
        // If only monthly_price is provided (e.g. from legacy form), set base_price as well
        updatePayload.base_price = body.monthly_price === null || body.monthly_price === '' ? 0 : Math.max(0, Number(body.monthly_price));
      }
    }
    if (body.partner_id !== undefined) {
      const cleanPId = body.partner_id && body.partner_id.trim() ? body.partner_id.trim() : null;
      updatePayload.partner_id = cleanPId;
      if (!cleanPId) {
        updatePayload.partner_commission_override = null;
      }
    }
    if (body.server_id !== undefined) {
      updatePayload.server_id = body.server_id && String(body.server_id).trim() ? String(body.server_id).trim() : null;
    }
    if (body.vendor_id !== undefined) {
      updatePayload.vendor_id = body.vendor_id && String(body.vendor_id).trim() ? String(body.vendor_id).trim() : null;
    }
    if (body.partner_commission_override !== undefined) {
      const targetPartnerId = updatePayload.partner_id !== undefined ? updatePayload.partner_id : body.partner_id;
      updatePayload.partner_commission_override =
        targetPartnerId &&
        body.partner_commission_override !== null &&
        body.partner_commission_override !== '' &&
        !isNaN(Number(body.partner_commission_override))
          ? Number(body.partner_commission_override)
          : null;
    }
    if (body.ray_baud_and_logs_enabled !== undefined) {
      updatePayload.ray_baud_and_logs_enabled = Boolean(body.ray_baud_and_logs_enabled);
    } else if (body.e911_status !== undefined) {
      updatePayload.ray_baud_and_logs_enabled = body.e911_status === 'VERIFIED' || body.e911_status === 'ACTIVE';
    }
    if (body.ray_baum_status !== undefined) {
      updatePayload.ray_baum_status = body.ray_baum_status
        ? String(body.ray_baum_status).trim().toUpperCase() === 'ACTIVE'
          ? 'ACTIVE'
          : 'INACTIVE'
        : 'INACTIVE';
    }
    if (body.connectivity_type !== undefined && ['PORTED', 'DATA_CIRCUITED', 'BOTH'].includes(body.connectivity_type)) {
      updatePayload.connectivity_type = body.connectivity_type;
    }
    if (body.onboarding_date !== undefined) {
      updatePayload.onboarding_date = body.onboarding_date && String(body.onboarding_date).trim() ? String(body.onboarding_date).trim() : null;
    }
    if (body.status !== undefined && body.status !== 'UNASSIGNED') updatePayload.status = body.status;
    if (body.billing_status !== undefined) {
      updatePayload.billing_status = body.billing_status;
      if (body.billed_date !== undefined) {
        updatePayload.billed_date = body.billed_date;
      } else if (body.billing_status === 'BILLING_DONE') {
        updatePayload.billed_date = new Date().toISOString().slice(0, 10);
      } else if (body.billing_status === 'BILLING_PENDING') {
        updatePayload.billed_date = null;
      }
    } else if (body.billed_date !== undefined) {
      updatePayload.billed_date = body.billed_date;
    }
    if (body.default_pbx_server_id !== undefined && [1, 2, 3].includes(Number(body.default_pbx_server_id))) {
      updatePayload.default_pbx_server_id = Number(body.default_pbx_server_id);
    }

    let { data: updatedProp, error: propErr } = await db
      .from('properties')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (propErr && propErr.message && (propErr.message.includes('billed_date') || propErr.message.includes('server_id') || propErr.message.includes('vendor_id') || propErr.message.includes('default_pbx_server_id'))) {
      if (propErr.message.includes('billed_date')) delete updatePayload.billed_date;
      if (propErr.message.includes('server_id')) delete updatePayload.server_id;
      if (propErr.message.includes('vendor_id')) delete updatePayload.vendor_id;
      if (propErr.message.includes('default_pbx_server_id')) delete updatePayload.default_pbx_server_id;
      const retry = await db
        .from('properties')
        .update(updatePayload)
        .eq('id', id)
        .select()
        .single();
      updatedProp = retry.data;
      propErr = retry.error;
    }

    if (propErr) {
      return NextResponse.json({ success: false, error: propErr.message }, { status: 400 });
    }

    // Keep organization_properties.status in sync with properties.status
    if (body.status !== undefined && body.status !== 'UNASSIGNED') {
      await db
        .from('organization_properties')
        .update({ status: body.status })
        .eq('property_id', id);
    }

    // Reassign organization if specified (Rule 1: One property can only belong to one organization)
    if (body.organization_id !== undefined) {
      // Find existing organization_properties link
      const { data: existingOp } = await supabase
        .from('organization_properties')
        .select('id, organization_id')
        .eq('property_id', id)
        .maybeSingle();

      if (!body.organization_id || body.organization_id === 'UNASSIGNED') {
        // Unassign property from organization
        await supabase.from('organization_properties').delete().eq('property_id', id);
      } else if (!existingOp) {
        // Insert new assignment
        const { data: newOp } = await supabase
          .from('organization_properties')
          .insert({
            organization_id: body.organization_id,
            property_id: id,
            status: body.status && body.status !== 'UNASSIGNED' ? body.status : 'ACTIVE',
          })
          .select('id')
          .single();

        if (newOp) {
          // Auto create onboarding record (Rule 3)
          await supabase.from('onboardings').insert({
            organization_property_id: newOp.id,
            status: 'DRAFT',
          });

          // Auto create e911 record
          await supabase.from('e911_records').insert({
            organization_property_id: newOp.id,
            emergency_address: `${updatedProp.address}, ${updatedProp.city}, ${updatedProp.state} ${updatedProp.zip_code}`,
            status: updatedProp.ray_baud_and_logs_enabled ? 'VERIFIED' : 'PENDING',
            verified_at: updatedProp.ray_baud_and_logs_enabled ? new Date().toISOString() : null,
          });
        }
      } else if (existingOp.organization_id !== body.organization_id) {
        // Update existing link to new org
        await supabase
          .from('organization_properties')
          .update({ organization_id: body.organization_id, status: body.status || 'ACTIVE' })
          .eq('id', existingOp.id);
      }
    }

    // Keep e911_records in sync with property e911 status, emergency address, and correction notes
    if (
      updatePayload.ray_baud_and_logs_enabled !== undefined ||
      body.emergency_address !== undefined ||
      body.correction_notes !== undefined ||
      body.e911_status !== undefined
    ) {
      const { data: opList } = await supabase
        .from('organization_properties')
        .select('id')
        .eq('property_id', id);

      if (opList && opList.length > 0) {
        const isVer = updatePayload.ray_baud_and_logs_enabled ?? (body.e911_status === 'VERIFIED');
        for (const op of opList) {
          const { data: existingE911 } = await supabase
            .from('e911_records')
            .select('id')
            .eq('organization_property_id', op.id)
            .maybeSingle();

          const e911Update: Record<string, any> = {
            updated_at: new Date().toISOString(),
          };
          if (updatePayload.ray_baud_and_logs_enabled !== undefined || body.e911_status !== undefined) {
            e911Update.status = isVer ? 'VERIFIED' : 'PENDING';
            e911Update.verified_at = isVer ? new Date().toISOString() : null;
          }
          if (body.emergency_address !== undefined) {
            e911Update.emergency_address = body.emergency_address ? String(body.emergency_address).trim() : `${updatedProp.address}, ${updatedProp.city}, ${updatedProp.state} ${updatedProp.zip_code}`;
          }
          if (body.correction_notes !== undefined) {
            e911Update.correction_notes = body.correction_notes ? String(body.correction_notes).trim() : null;
          }

          if (existingE911) {
            await supabase
              .from('e911_records')
              .update(e911Update)
              .eq('id', existingE911.id);
          } else {
            await supabase.from('e911_records').insert({
              organization_property_id: op.id,
              emergency_address: e911Update.emergency_address || `${updatedProp.address}, ${updatedProp.city}, ${updatedProp.state} ${updatedProp.zip_code}`,
              status: isVer ? 'VERIFIED' : 'PENDING',
              verified_at: isVer ? new Date().toISOString() : null,
              correction_notes: e911Update.correction_notes || null,
            });
          }
        }
      }
    }

    // Update onboarding stage if specified
    if (body.onboarding_stage !== undefined) {
      const rawStage = String(body.onboarding_stage).trim().toUpperCase();
      const STAGE_TRANSFORMS: Record<string, string> = {
        'DRAFT INITIALIZED': 'DRAFT',
        'DRAFT': 'DRAFT',
        'CONTRACT SENT': 'CONTRACT_SENT',
        'CONTRACT_SENT': 'CONTRACT_SENT',
        'SIGNED': 'SIGNED',
        'CONTRACT SIGNED & WAITING FOR LOA': 'SIGNED',
        'PORTING WAITING': 'PORTING_WAITING',
        'PORTING_WAITING': 'PORTING_WAITING',
        'PORTING SUBMITTED': 'PORTING_SUBMITTED',
        'PORTING_SUBMITTED': 'PORTING_SUBMITTED',
        'SOF WAITING': 'SOF_WAITING',
        'SOF REVIEW': 'SOF_WAITING',
        'SOF_WAITING': 'SOF_WAITING',
        'FOC RECEIVED': 'FOC_RECEIVED',
        'FOC CONFIRMED': 'FOC_RECEIVED',
        'FOC_RECEIVED': 'FOC_RECEIVED',
        'ONBOARDED': 'COMPLETED',
        'COMPLETED': 'COMPLETED',
      };
      const normalizedStage = STAGE_TRANSFORMS[rawStage] || rawStage;

      const { data: op } = await supabase
        .from('organization_properties')
        .select('id')
        .eq('property_id', id)
        .maybeSingle();

      if (op) {
        const { data: existingOnboarding } = await supabase
          .from('onboardings')
          .select('id')
          .eq('organization_property_id', op.id)
          .maybeSingle();

        if (existingOnboarding) {
          await supabase
            .from('onboardings')
            .update({ status: normalizedStage, updated_at: new Date().toISOString() })
            .eq('id', existingOnboarding.id);
        } else {
          await supabase.from('onboardings').insert({
            organization_property_id: op.id,
            status: normalizedStage,
          });
        }
      }
    }

    // Central Audit Log
    await logAuditEvent({
      action: body.status && body.status !== updatedProp.status ? 'PROPERTY_STATUS_CHANGED' : 'PROPERTY_UPDATED',
      entity_type: 'PROPERTY',
      entity_id: id,
      entity_name: updatedProp.name,
      changes: body,
    });

    return NextResponse.json({ success: true, data: updatedProp });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    const { data: prop } = await supabase.from('properties').select('name').eq('id', id).maybeSingle();

    if (!prop) {
      return NextResponse.json({ success: false, error: 'Property not found' }, { status: 404 });
    }

    // Try hard delete after unlinking relations
    try {
      await supabase.from('organization_properties').delete().eq('property_id', id);
      await supabase.from('ray_baum_records').delete().eq('property_id', id);
      await supabase.from('e911_records').delete().eq('property_id', id);
      const { error: delErr } = await supabase.from('properties').delete().eq('id', id);
      if (delErr) {
        // Fallback to ARCHIVED if constraint still prevents deletion
        await supabase
          .from('properties')
          .update({ status: 'ARCHIVED', updated_at: new Date().toISOString() })
          .eq('id', id);
      }
    } catch {
      await supabase
        .from('properties')
        .update({ status: 'ARCHIVED', updated_at: new Date().toISOString() })
        .eq('id', id);
    }

    // Central Audit Log
    await logAuditEvent({
      action: 'PROPERTY_DELETED',
      entity_type: 'PROPERTY',
      entity_id: id,
      entity_name: prop.name,
      changes: { deleted: true },
    });

    return NextResponse.json({ success: true, message: 'Property deleted successfully' });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}
