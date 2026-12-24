import type { VendorMaster } from '@/types';

/** A record's party in the register, by id or by name: each party is searched for once, not on every row of a list. */
export function vendorLookup(vendors: readonly VendorMaster[]) {
  const found = new Map<string, VendorMaster | undefined>();
  return (record: { vendor_id?: string; vendor_name?: string }): VendorMaster | undefined => {
    const key = `${record.vendor_id ?? ''}|${record.vendor_name ?? ''}`;
    if (!found.has(key)) {
      const name = record.vendor_name?.toLowerCase();
      found.set(
        key,
        vendors.find((v) => v.id === record.vendor_id || (Boolean(name) && (v.name ?? '').toLowerCase() === name))
      );
    }
    return found.get(key);
  };
}
