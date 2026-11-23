export interface CircuitPartnerCommissionItem {
  partnerId: string;
  propertyId: string;
  propertyName: string;
  circuitId: string;
  carrierName: string;
  bandwidth: string;
  aaaShare: number;
  rate: number;
  commission: number;
}

/**
 * Computes partner commissions on Data Circuits for a given YYYY-MM month.
 * Strictly cash-basis: only counts months where revenue_received === true.
 */
export function computeCircuitPartnerCommissionsForMonth(params: {
  monthKey: string;
  circuits: any[];
  circuitRevs: any[];
  propsById: Map<string, any>;
  partnersById: Map<string, any>;
}): CircuitPartnerCommissionItem[] {
  const { monthKey, circuits, circuitRevs, propsById, partnersById } = params;
  const circuitsById = new Map<string, any>(circuits.map((c: any) => [c.id, c]));
  const results: CircuitPartnerCommissionItem[] = [];

  for (const rev of circuitRevs) {
    if (rev.month_key !== monthKey || !rev.revenue_received) continue;

    const circuit = circuitsById.get(rev.data_circuit_id);
    if (!circuit) continue;

    const prop = propsById.get(circuit.property_id);
    const effectivePartnerId = circuit.partner_id || prop?.partner_id;
    if (!effectivePartnerId) continue;

    const partner = partnersById.get(effectivePartnerId);
    if (!partner) continue;

    const override = circuit.partner_circuit_commission_override;
    const rate =
      override !== null && override !== undefined && override !== ''
        ? Number(override)
        : Number(partner.default_data_circuit_commission_rate || 0);

    if (rate <= 0) continue;

    const aaaShare = Number(rev.revenue_share_amount || 0);
    if (aaaShare <= 0) continue;

    const commission = Math.round(aaaShare * (rate / 100) * 100) / 100;

    results.push({
      partnerId: effectivePartnerId,
      propertyId: circuit.property_id,
      propertyName: prop?.name || 'Property',
      circuitId: circuit.id,
      carrierName: circuit.carrier_name || 'Data Circuit',
      bandwidth: circuit.bandwidth || '',
      aaaShare,
      rate,
      commission,
    });
  }

  return results;
}
