'use client';

import React from 'react';
import { InvoiceUploadPanel } from './InvoiceUploadPanel';

interface InvoiceUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  preselectedPOId?: string;
}

export function InvoiceUploadModal({
  isOpen,
  onClose,
  onSuccess,
  preselectedPOId,
}: InvoiceUploadModalProps) {
  return (
    <InvoiceUploadPanel
      mode="modal"
      isOpen={isOpen}
      onClose={onClose}
      onSuccess={onSuccess}
      preselectedPOId={preselectedPOId}
    />
  );
}
