'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { ShieldBan, Trash2, Loader2, Search, CheckCircle2, Clock } from 'lucide-react';

interface PropertyOption {
  id: string;
  name: string;
}

interface DidOption {
  id: string;
  property_id: string | null;
  phone_number: string;
  normalized_did?: string;
}

interface BlacklistRecord {
  id: string;
  property_id: string;
  did: string;
  blocked_number: string;
  reason?: string | null;
  synced_to_pbx?: boolean;
  created_at: string;
  property?: { id: string; name: string } | null;
}

interface BlacklistManagerPanelProps {
  apiBasePath: '/api/admin/blacklist' | '/api/client/blacklist';
  properties: PropertyOption[];
  dids: DidOption[];
  lockedPropertyId?: string;
  onToast?: (title: string, message: string, type?: 'success' | 'error') => void;
}

export function BlacklistManagerPanel({
  apiBasePath,
  properties,
  dids,
  lockedPropertyId,
  onToast,
}: BlacklistManagerPanelProps) {
  const [selectedPropertyId, setSelectedPropertyId] = useState(lockedPropertyId || properties[0]?.id || '');
  const [selectedDid, setSelectedDid] = useState('ALL');
  const [numbersInput, setNumbersInput] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<BlacklistRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    if (lockedPropertyId) {
      setSelectedPropertyId(lockedPropertyId);
    } else if (!selectedPropertyId && properties.length > 0) {
      setSelectedPropertyId(properties[0].id);
    }
  }, [lockedPropertyId, properties, selectedPropertyId]);

  const propertyDids = useMemo(() => {
    return dids.filter((d) => !selectedPropertyId || d.property_id === selectedPropertyId);
  }, [dids, selectedPropertyId]);

  const fetchRecords = useCallback(async () => {
    try {
      setLoading(true);
      const url = lockedPropertyId
        ? `${apiBasePath}?property_id=${encodeURIComponent(lockedPropertyId)}`
        : apiBasePath;
      const res = await fetch(url);
      const json = await res.json();
      if (json.success) {
        setRecords(json.data || []);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [apiBasePath, lockedPropertyId]);

  useEffect(() => {
    fetchRecords();
  }, [fetchRecords]);

  const handleBlockCallers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPropertyId) {
      onToast?.('Select Property', 'Please select a property first.', 'error');
      return;
    }
    if (!numbersInput.trim()) {
      onToast?.('Missing Numbers', 'Enter at least one caller number to block.', 'error');
      return;
    }
    try {
      setSubmitting(true);
      const res = await fetch(apiBasePath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: selectedPropertyId,
          did: selectedDid,
          blocked_numbers: numbersInput,
          reason: reason.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to block caller numbers.');
      }
      onToast?.('Callers Blocked', json.message || 'Blocked numbers saved.', 'success');
      setNumbersInput('');
      setReason('');
      fetchRecords();
    } catch (err: any) {
      onToast?.('Error', err.message || 'Failed to block caller numbers.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnblock = async (id: string) => {
    try {
      setRemovingId(id);
      const res = await fetch(`${apiBasePath}?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to unblock caller.');
      }
      onToast?.('Caller Unblocked', 'Removed number from blacklist.', 'success');
      fetchRecords();
    } catch (err: any) {
      onToast?.('Error', err.message || 'Failed to unblock caller.', 'error');
    } finally {
      setRemovingId(null);
    }
  };

  const filteredRecords = records.filter((r) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      r.blocked_number.toLowerCase().includes(q) ||
      r.did.toLowerCase().includes(q) ||
      (r.property?.name || '').toLowerCase().includes(q) ||
      (r.reason || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      {/* Block Incoming Call Form */}
      <form
        onSubmit={handleBlockCallers}
        className="p-5 rounded-2xl bg-white dark:bg-[#13151c] border border-slate-200/80 dark:border-[#222430] shadow-xs space-y-4"
      >
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldBan className="w-4 h-4 text-rose-600" />
            Blacklist Incoming Call
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Block specific caller numbers from reaching a property number or all numbers on a property.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {!lockedPropertyId && (
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Property *
              </label>
              <select
                value={selectedPropertyId}
                onChange={(e) => {
                  setSelectedPropertyId(e.target.value);
                  setSelectedDid('ALL');
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#1a1c24] border border-slate-200 dark:border-[#222430] text-xs font-semibold text-slate-900 dark:text-white"
              >
                <option value="">Select a property</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
              Property Number (DID) *
            </label>
            <select
              value={selectedDid}
              onChange={(e) => setSelectedDid(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#1a1c24] border border-slate-200 dark:border-[#222430] text-xs font-semibold text-slate-900 dark:text-white"
            >
              <option value="ALL">All Property Numbers</option>
              {propertyDids.map((d) => (
                <option key={d.id} value={d.normalized_did || d.phone_number}>
                  {d.phone_number}
                </option>
              ))}
            </select>
          </div>

          <div className={lockedPropertyId ? '' : 'sm:col-span-2'}>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
              Reason / Note (Optional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Spam / Robocall"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#1a1c24] border border-slate-200 dark:border-[#222430] text-xs text-slate-900 dark:text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
            Caller Numbers to Block *
          </label>
          <textarea
            rows={3}
            value={numbersInput}
            onChange={(e) => setNumbersInput(e.target.value)}
            placeholder={'Enter caller 10 digit numbers, for example:\n2125551234\n3105551234'}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#1a1c24] border border-slate-200 dark:border-[#222430] text-xs font-mono text-slate-900 dark:text-white"
          />
          <p className="text-[11px] text-slate-400 mt-1">
            Add one or multiple numbers separated by comma, space, or new line.
          </p>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldBan className="w-3.5 h-3.5" />}
          <span>Block Caller(s)</span>
        </button>
      </form>

      {/* Blacklisted Numbers List */}
      <div className="bg-white dark:bg-[#13151c] border border-slate-200/80 dark:border-[#222430] rounded-2xl shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-[#222430] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Blacklisted Numbers</h3>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-[#1e202b] text-slate-700 dark:text-slate-300">
              {filteredRecords.length}
            </span>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search blocked number, DID..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#1a1c24] border border-slate-200 dark:border-[#222430] text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-[#101218] border-b border-slate-200 dark:border-[#222430] text-[10.5px] font-bold uppercase text-slate-500">
              <tr>
                {!lockedPropertyId && <th className="py-3 px-4">Property</th>}
                <th className="py-3 px-4">Target DID</th>
                <th className="py-3 px-4">Blocked Caller</th>
                <th className="py-3 px-4">Reason</th>
                <th className="py-3 px-4">PBX Sync</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#1f212c]">
              {loading ? (
                <tr>
                  <td colSpan={lockedPropertyId ? 5 : 6} className="py-10 text-center text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-500" />
                    Loading blacklisted numbers...
                  </td>
                </tr>
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={lockedPropertyId ? 5 : 6} className="py-10 text-center text-slate-400">
                    No blocked callers found.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/60 dark:hover:bg-[#181a24]">
                    {!lockedPropertyId && (
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                        {rec.property?.name || 'Property'}
                      </td>
                    )}
                    <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                      {rec.did === 'ALL' ? 'All Property Numbers' : rec.did}
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-rose-600 dark:text-rose-400">
                      {rec.blocked_number}
                    </td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                      {rec.reason || '—'}
                    </td>
                    <td className="py-3 px-4">
                      {rec.synced_to_pbx ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Synced
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300">
                          <Clock className="w-3 h-3" /> Saved Locally
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={removingId === rec.id}
                        onClick={() => handleUnblock(rec.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-[11px] font-bold cursor-pointer transition disabled:opacity-50"
                      >
                        {removingId === rec.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        Unblock
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
