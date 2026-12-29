import type { UserProfile, UserRole } from '@/types';

/**
 * The view-only login (Sunny, 23 Dec): one more login, separate from the person's other one, that sees everything,
 * payments included, and changes nothing. The server refuses its writes (access-policy.ts); on the device the store
 * refuses them too, so nothing looks saved that is not. It may still change its own name, phone and PIN. The
 * Auditor login (Sunny, 25 Dec) is view only as well: it keeps its own saved views and its marks (checked, or a question), and changes no record.
 */
export const isViewOnlyRole = (role: UserRole | null | undefined): boolean => role === 'viewer' || role === 'explorer';
export const isViewOnly = (user: Pick<UserProfile, 'role'> | null | undefined): boolean => isViewOnlyRole(user?.role);

export const VIEW_ONLY_MESSAGE = 'This login is view only: it sees everything and changes nothing.';

export class ViewOnlyError extends Error {
  constructor() {
    super(VIEW_ONLY_MESSAGE);
    this.name = 'ViewOnlyError';
  }
}

/** Every method of the store that changes records. A new one must be added here: view-only.test.ts checks. */
export const STORE_CHANGES = [
  'broadcastNotification', 'approveSite', 'rejectSite', 'addSite', 'addItem', 'addVendor', 'setPartyCreditDays', 'setPartyBankDetails',
  'setAllowPastRequirementDates', 'setGrnPhotosRequired', 'setDirectorNames', 'setAllowDeletingEntries', 'setAllowStockCount',
  'setAllowPurchaseHeadGRN', 'setGRNVerifiers', 'setQuotesRequiredAbove', 'setStepDays', 'setSignUpOpen', 'setBillingCompanies', 'verifyGRN',
  'createRequirement', 'replyToRequirementQuery', 'updateRequirementStatus', 'createAdvancePayment', 'requestPOAdvance',
  'approvePOAdvance', 'rejectPOAdvance', 'recordPOAdvance', 'payPOAdvance', 'createPOSet', 'createPO', 'approvePO', 'rejectStorePO', 'updatePOStatus',
  'recordDispatchReminder', 'validateGRNReceipt', 'createGRN', 'approvePayment', 'markPaymentPaid', 'recordPaymentDone', 'addDieselLog',
  'addChallan', 'addChallanGroup', 'addChallanWithStock', 'receiveChallanGroup', 'rejectChallanGroup', 'requestChallanEdit', 'decideChallanEdit',
  'withdrawChallanEdit', 'rejectDirectDelivery', 'rejectChallan', 'receiveChallan', 'receivePODirect', 'addInvoice', 'addInvoiceGroup',
  'approveBillGroup', 'payBillGroup', 'closePOInvoicing', 'updateInvoiceStatus', 'addPurchaseReturn', 'updatePurchaseReturnStatus',
  'addVendorCreditNote', 'deleteVendorCreditNote', 'editPO', 'reapproveRevisedPO', 'overrideFinalChecklist', 'registerUser',
  'approveUser', 'rejectUser', 'updateUserRole', 'setItemHeads', 'setPurchaseHeads', 'setHiddenDetails', 'setTransportSettings', 'mergeStockItems', 'separateStockItem',
  'receiveIntoStock', 'addVehicle', 'updateVehicle', 'importFleet', 'issueFromStock', 'markRequirementComplete', 'addOpeningStock',
  'recordStockCount', 'moveStock', 'deleteStockCount', 'importOpeningStock', 'setOpeningGroup', 'setStockMinLevel',
  'correctOpeningStock', 'deleteEntry', 'updateUserScope', 'deleteUser',
] as const;

/** Methods that save, and are left to a view-only login: its own name and phone, and an Auditor's own views, what it follows and its marks. */
export const STORE_CHANGES_LEFT_OPEN = ['updateUserDetails', 'saveView', 'deleteView', 'setBoard', 'shareView', 'followRequirement', 'noteFollowedMoves', 'setAuditMark'] as const;
