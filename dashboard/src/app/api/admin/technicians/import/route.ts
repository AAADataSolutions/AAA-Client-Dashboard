import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

function normPhone(p: string): string {
  return String(p || '').replace(/[^0-9]/g, '');
}

export async function POST(request: NextRequest) {
  try {
    const supabase = createAdminClient() || (await createClient());
    const body = await request.json();
    const rows = body.rows;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ success: false, error: 'No technician rows provided for import.' }, { status: 400 });
    }

    const { data: existingTechs } = await supabase.from('technicians').select('*');
    const byPhone = new Map<string, any>();
    const byName = new Map<string, any>();
    (existingTechs || []).forEach((t: any) => {
      const np = normPhone(t.phone_no || '');
      if (np) byPhone.set(np, t);
      if (t.name) byName.set(String(t.name).trim().toLowerCase(), t);
    });

    const toInsert: any[] = [];
    let updatedCount = 0;
    let skippedCount = 0;
    const errors: Array<{ row: number; name: string; reason: string }> = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const name = (r.name || r['Technician Name'] || r['Name'] || '').trim();
      const area_name = (r.area_name || r['Area Name'] || r['Area'] || r['Location'] || '').trim();
      const phone_no = (r.phone_no || r['Phone No'] || r['Phone Number'] || r['Phone'] || '').trim();
      const statusRaw = (r.status || r['Status'] || '').trim().toUpperCase();
      const status = ['ACTIVE', 'INACTIVE'].includes(statusRaw) ? statusRaw : undefined;

      if (!name) {
        errors.push({ row: idx + 1, name: 'Unknown', reason: 'Missing technician name' });
        continue;
      }
      if (!area_name) {
        errors.push({ row: idx + 1, name, reason: 'Missing service area name' });
        continue;
      }
      if (!phone_no) {
        errors.push({ row: idx + 1, name, reason: 'Missing phone number' });
        continue;
      }

      const np = normPhone(phone_no);
      const existing = (np ? byPhone.get(np) : null) || byName.get(name.toLowerCase());

      if (existing) {
        const isBlank = (v: any) => v === null || v === undefined || String(v).trim() === '';
        const updates: Record<string, any> = {};
        if (isBlank(existing.name) && name) updates.name = name;
        if (isBlank(existing.area_name) && area_name) updates.area_name = area_name;
        if (isBlank(existing.phone_no) && phone_no) updates.phone_no = phone_no;
        if (isBlank(existing.status) && status) updates.status = status;

        if (Object.keys(updates).length > 0) {
          updates.updated_at = new Date().toISOString();
          const { data: upd, error: updErr } = await supabase
            .from('technicians')
            .update(updates)
            .eq('id', existing.id)
            .select()
            .single();
          if (updErr) {
            errors.push({ row: idx + 1, name, reason: updErr.message });
          } else {
            updatedCount++;
            if (upd) {
              if (np) byPhone.set(np, upd);
              byName.set(name.toLowerCase(), upd);
            }
          }
        } else {
          skippedCount++;
        }
        continue;
      }

      const newRow = {
        name,
        area_name,
        phone_no,
        status: status || 'ACTIVE',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      toInsert.push(newRow);
      if (np) byPhone.set(np, newRow);
      byName.set(name.toLowerCase(), newRow);
    }

    let insertedCount = 0;
    if (toInsert.length > 0) {
      const { data, error } = await supabase
        .from('technicians')
        .insert(toInsert)
        .select();

      if (error) {
        console.error('[Technicians Bulk Import Error]:', error);
        return NextResponse.json({ success: false, error: error.message }, { status: 400 });
      }
      insertedCount = data?.length || toInsert.length;
    }

    if (insertedCount === 0 && updatedCount === 0 && skippedCount === 0) {
      return NextResponse.json(
        {
          success: false,
          error: 'None of the provided rows had valid Name, Area Name, and Phone Number.',
          errors,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      importedCount: insertedCount,
      updatedCount,
      skippedCount,
      errors,
      message: `Imported ${insertedCount} new, updated ${updatedCount}, skipped ${skippedCount} unchanged technician(s).`,
    });
  } catch (err: any) {
    console.error('[Technicians Import Catch]:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
