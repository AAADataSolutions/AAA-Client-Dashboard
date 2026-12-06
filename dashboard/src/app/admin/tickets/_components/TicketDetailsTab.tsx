'use client';

import React, { useState } from 'react';
import { User, Mail, Phone, Tag, Hotel, Paperclip, FileImage, Maximize2, RefreshCw, Search, Link2 } from 'lucide-react';
import { TicketPriority, TicketDetailData, getPriorityBadge } from './types';

interface TicketDetailsTabProps {
  data: TicketDetailData;
  activeTicketId: string;
  onUpdatePriority: (ticketId: string, priority: TicketPriority) => void;
  onSwitchToAttachments: () => void;
  onZoomImage: (url: string, name: string) => void;
}

export default function TicketDetailsTab({
  data,
  activeTicketId,
  onUpdatePriority,
  onSwitchToAttachments,
  onZoomImage,
}: TicketDetailsTabProps) {
  const attachmentsCount = data.attachments?.length || 0;
  const [syncingOdoo, setSyncingOdoo] = useState(false);
  const [odooMsg, setOdooMsg] = useState<string | null>(null);
  const [showCustomerSearch, setShowCustomerSearch] = useState(false);
  const [customerQuery, setCustomerQuery] = useState('');
  const [searchingCustomers, setSearchingCustomers] = useState(false);
  const [customerResults, setCustomerResults] = useState<Array<{ id: number; name: string; phone: string; email: string }>>([]);

  const handleSyncOdoo = async (manualCustomerId?: number) => {
    try {
      setSyncingOdoo(true);
      setOdooMsg(null);
      const res = await fetch(`/api/admin/tickets/${activeTicketId}/odoo-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(manualCustomerId ? { odoo_customer_id: manualCustomerId } : {}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setOdooMsg(json.error || 'Sync failed');
      } else {
        setShowCustomerSearch(false);
        setCustomerResults([]);
        setOdooMsg(
          json.action === 'CREATED_IN_ODOO'
            ? `Created in Odoo (#${json.ticketRef})`
            : `Synced with Odoo (#${json.ticketRef}) — Stage: ${json.odooStage || json.mappedStatus}`
        );
      }
    } catch (e: any) {
      setOdooMsg(e.message || 'Sync error');
    } finally {
      setSyncingOdoo(false);
    }
  };

  const handleSearchOdooCustomers = async () => {
    const q = customerQuery.trim();
    if (!q) return;
    try {
      setSearchingCustomers(true);
      setOdooMsg(null);
      const res = await fetch(`/api/admin/odoo/customers?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        setOdooMsg(json.error || 'Customer search failed');
        setCustomerResults([]);
      } else {
        setCustomerResults(json.customers || []);
        if (!json.customers || json.customers.length === 0) {
          setOdooMsg(`No Odoo customers found for "${q}"`);
        }
      }
    } catch (e: any) {
      setOdooMsg(e.message || 'Customer search error');
    } finally {
      setSearchingCustomers(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
      {/* Odoo Helpdesk Sync Card */}
      <div className="p-3.5 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-900/40 space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 block">
              Odoo Helpdesk Sync
            </span>
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 block mt-0.5">
              {data.odoo_ticket_ref
                ? `Linked to Odoo Ticket #${data.odoo_ticket_ref}`
                : data.odoo_sync_error
                ? `Not synced: ${data.odoo_sync_error}`
                : 'Not yet linked to Odoo'}
            </span>
            {odooMsg && (
              <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 block mt-0.5">
                {odooMsg}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!data.odoo_ticket_ref && (
              <button
                type="button"
                onClick={() => {
                  setShowCustomerSearch((prev) => !prev);
                  if (!customerQuery && data.property_name) setCustomerQuery(data.property_name);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1a1c24] border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Link Customer</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSyncOdoo()}
              disabled={syncingOdoo}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingOdoo ? 'animate-spin' : ''}`} />
              <span>{data.odoo_ticket_ref ? 'Sync Status' : 'Push to Odoo'}</span>
            </button>
          </div>
        </div>

        {!data.odoo_ticket_ref && showCustomerSearch && (
          <div className="pt-2 border-t border-indigo-200/60 dark:border-indigo-900/40 space-y-2">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={customerQuery}
                onChange={(e) => setCustomerQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSearchOdooCustomers();
                  }
                }}
                placeholder="Search Odoo customer by name or phone..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1a1c24] border border-indigo-200 dark:border-[#2a2c3a] text-xs text-slate-900 dark:text-white outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={handleSearchOdooCustomers}
                disabled={searchingCustomers}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3 h-3" />
                <span>{searchingCustomers ? 'Searching...' : 'Search'}</span>
              </button>
            </div>
            {customerResults.length > 0 && (
              <div className="max-h-36 overflow-y-auto space-y-1">
                {customerResults.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-[#1a1c24] border border-slate-200 dark:border-[#2a2c3a]"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white truncate">{c.name}</p>
                      <p className="text-[10.5px] text-slate-500 truncate">
                        ID #{c.id}{c.phone ? ` • ${c.phone}` : ''}{c.email ? ` • ${c.email}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={syncingOdoo}
                      onClick={() => handleSyncOdoo(c.id)}
                      className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-[10.5px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      Link &amp; Sync
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {/* Customer & Organization Info Card */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#111217] border border-slate-200/80 dark:border-[#222430] space-y-3">
        <h4 className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px] flex items-center gap-1.5">
          <User className="w-3.5 h-3.5 text-blue-600" />
          <span>Client &amp; Contact Details</span>
        </h4>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Organization</span>
            <span className="font-bold text-slate-900 dark:text-white text-xs block mt-0.5">
              {data.organization_name}
            </span>
          </div>

          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Reported By</span>
            <span className="font-bold text-slate-900 dark:text-white text-xs block mt-0.5">
              {data.created_by_name}
            </span>
            {data.created_by_email && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 flex items-center gap-1">
                <Mail className="w-3 h-3" /> {data.created_by_email}
              </span>
            )}
          </div>

          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Contact Phone No.</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200 text-xs block mt-0.5 flex items-center gap-1">
              <Phone className="w-3 h-3 text-emerald-500" />
              {data.created_by_phone || data.related_items?.['Your Phone No.'] || 'Not provided'}
            </span>
          </div>

          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Assigned Staff</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200 text-xs block mt-0.5">
              {data.assigned_to_name}
            </span>
          </div>
        </div>
      </div>

      {/* Ticket Meta & Priority Card */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#111217] border border-slate-200/80 dark:border-[#222430] space-y-3">
        <h4 className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px] flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-blue-600" />
          <span>Category &amp; Classification</span>
        </h4>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Ticket Category</span>
            <span className="inline-flex items-center px-2.5 py-1 rounded-lg font-bold text-xs bg-slate-200/70 dark:bg-[#20222a] text-slate-800 dark:text-slate-200 mt-1">
              {data.category}
            </span>
          </div>

          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Priority Level</span>
            <div className="flex items-center gap-2 mt-1">
              <select
                value={data.priority}
                onChange={(e) => onUpdatePriority(activeTicketId, e.target.value as TicketPriority)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${getPriorityBadge(data.priority)}`}
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="URGENT">URGENT</option>
              </select>
            </div>
          </div>

          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Created Timestamp</span>
            <span className="text-slate-700 dark:text-slate-300 font-medium text-xs block mt-0.5">
              {new Date(data.created_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}, {new Date(data.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>

          <div>
            <span className="text-slate-400 text-[10.5px] block font-medium">Last Activity</span>
            <span className="text-slate-700 dark:text-slate-300 font-medium text-xs block mt-0.5">
              {new Date(data.updated_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}, {new Date(data.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        </div>
      </div>

      {/* Associated Operational Items Card */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#111217] border border-slate-200/80 dark:border-[#222430] space-y-3">
        <h4 className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px] flex items-center gap-1.5">
          <Hotel className="w-3.5 h-3.5 text-blue-600" />
          <span>Associated Client Resources</span>
        </h4>

        <div className="space-y-2.5">
          <div className="flex items-start justify-between py-1.5 border-b border-slate-200/60 dark:border-[#1e2029]">
            <span className="text-slate-500 dark:text-slate-400 font-medium">Hospitality Property:</span>
            <span className="font-bold text-slate-900 dark:text-white text-right">
              {data.property_name} {data.property_location ? `(${data.property_location})` : ''}
            </span>
          </div>

          {data.related_items?.['E911'] && (
            <div className="flex items-start justify-between py-1.5 border-b border-slate-200/60 dark:border-[#1e2029]">
              <span className="text-slate-500 dark:text-slate-400 font-medium">E911 Record:</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 text-right">
                {data.related_items['E911']}
              </span>
            </div>
          )}

          {data.related_items?.['Onboarding'] && (
            <div className="flex items-start justify-between py-1.5 border-b border-slate-200/60 dark:border-[#1e2029]">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Onboarding Pipeline:</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 text-right">
                {data.related_items['Onboarding']}
              </span>
            </div>
          )}

          {data.related_items?.['Service'] && (
            <div className="flex items-start justify-between py-1.5 border-b border-slate-200/60 dark:border-[#1e2029]">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Telecom Line / DID:</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 text-right">
                {data.related_items['Service']}
              </span>
            </div>
          )}

          {data.related_items?.['Porting'] && (
            <div className="flex items-start justify-between py-1.5">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Porting Request:</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 text-right">
                {data.related_items['Porting']}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Description Card */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#111217] border border-slate-200/80 dark:border-[#222430] space-y-2">
        <h4 className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">
          Issue Description
        </h4>
        <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
          {data.clean_description || 'No description entered.'}
        </p>
      </div>

      {/* Attachments Preview */}
      {attachmentsCount > 0 && (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#111217] border border-slate-200/80 dark:border-[#222430] space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Paperclip className="w-3.5 h-3.5 text-blue-600" />
              <span>Attached Screenshots ({attachmentsCount})</span>
            </h4>
            <button
              onClick={onSwitchToAttachments}
              className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
            >
              View All
            </button>
          </div>

          <div className="flex gap-2 flex-wrap">
            {(data.attachments || []).map((att) => (
              <div
                key={att.id}
                onClick={() => {
                  if (att.url) {
                    onZoomImage(att.url, att.file_name);
                  }
                }}
                className="w-20 h-20 rounded-lg border border-slate-200 dark:border-[#2a2c3a] overflow-hidden bg-slate-100 dark:bg-[#15161c] relative group cursor-pointer"
              >
                {att.url ? (
                  <img
                    src={att.url}
                    alt={att.file_name}
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                    className="w-full h-full object-cover group-hover:scale-105 transition"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <FileImage className="w-6 h-6 text-slate-400" />
                  </div>
                )}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white">
                  <Maximize2 className="w-4 h-4" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
