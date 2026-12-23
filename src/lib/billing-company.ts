import type { AppSettings, BillingCompany, PurchaseOrder } from '@/types';
import { validateIndianGSTIN } from './utils';

/**
 * The company a vendor bills (Sunny, 23 Dec): the client buys in the name of more than one company, and the invoices
 * are sorted by it. The Director types the companies in Settings; with two or more, every new PO names one. A company
 * on a PO is a copy, so a paper already sent never changes when the list does.
 */

export const NO_COMPANY = '__none__';
export const NO_COMPANY_LABEL = 'Not chosen';

export const billingCompanies = (settings: Pick<AppSettings, 'billing_companies'> | null | undefined): BillingCompany[] => settings?.billing_companies ?? [];

/** Whether a PO must say which company is billed: only once there is a choice. */
export const asksBillingCompany = (settings: Pick<AppSettings, 'billing_companies'> | null | undefined): boolean => billingCompanies(settings).length > 1;

const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The list as it is saved: names and addresses tidied, GSTINs in capitals. Throws what is wrong with it. */
export function cleanBillingCompanies(list: readonly BillingCompany[]): BillingCompany[] {
  const seen = new Set<string>();
  return list.map((c) => {
    const name = c.name.trim().replace(/\s+/g, ' ');
    if (!name) throw new Error('Enter the company’s name.');
    if (seen.has(nameKey(name))) throw new Error(`${name} is in the list already.`);
    seen.add(nameKey(name));
    const gstin = (c.gstin ?? '').replace(/\s+/g, '').toUpperCase();
    if (gstin && !validateIndianGSTIN(gstin)) throw new Error(`The GSTIN of ${name} is not a 15-character GSTIN. It can be left empty.`);
    const address = (c.address ?? '').trim();
    return { id: c.id, name, ...(gstin ? { gstin } : {}), ...(address ? { address } : {}) };
  });
}

/** What a PO keeps of the company chosen. */
export function billingCompanyFields(company: BillingCompany | undefined): Pick<PurchaseOrder, 'billing_company_id' | 'billing_company_name' | 'billing_company_gstin' | 'billing_company_address'> {
  if (!company) return {};
  return { billing_company_id: company.id, billing_company_name: company.name, billing_company_gstin: company.gstin, billing_company_address: company.address };
}

type CompanyPO = Pick<PurchaseOrder, 'billing_company_id' | 'billing_company_name'>;

/** The company a PO is billed to, by the name it has now in Settings, else the name on the PO. */
export function companyOfPO(po: CompanyPO | undefined, companies: readonly BillingCompany[]): string | undefined {
  if (!po?.billing_company_id) return undefined;
  return companies.find((c) => c.id === po.billing_company_id)?.name ?? po.billing_company_name;
}
