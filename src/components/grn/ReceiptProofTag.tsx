'use client';

import React from 'react';
import { CameraOff } from 'lucide-react';

/**
 * Marks a receipt (or the payment raised from it) saved without documents, with the receiver's reason, so the Director
 * sees it before approving the payment.
 */
export function NoPhotoTag({ reason, className = '' }: { reason?: string; className?: string }) {
  if (!reason) return null;
  return (
    <span
      data-testid="no-photo-tag"
      title={`Received without documents: ${reason}`}
      className={`inline-flex items-start gap-1 px-2 py-0.5 rounded-lg text-xs font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 ${className}`}
    >
      <CameraOff className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden="true" />
      <span>No document: {reason}</span>
    </span>
  );
}
