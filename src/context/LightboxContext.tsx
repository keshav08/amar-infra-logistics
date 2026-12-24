'use client';

import React, { createContext, useContext, useState, ReactNode } from 'react';

export interface LightboxImage {
  url: string;
  title?: string;
  subtitle?: string;
  timestamp?: string;
  /** Every file of the record, when it has more than one: the viewer steps through them, starting at `url`. */
  files?: { url: string; name?: string }[];
}

interface LightboxContextType {
  openLightbox: (image: LightboxImage) => void;
  closeLightbox: () => void;
  currentImage: LightboxImage | null;
  isOpen: boolean;
}

const LightboxContext = createContext<LightboxContextType | undefined>(undefined);

export function LightboxProvider({ children }: { children: ReactNode }) {
  const [currentImage, setCurrentImage] = useState<LightboxImage | null>(null);

  const openLightbox = (image: LightboxImage) => {
    setCurrentImage(image);
  };

  const closeLightbox = () => {
    setCurrentImage(null);
  };

  return (
    <LightboxContext.Provider
      value={{
        openLightbox,
        closeLightbox,
        currentImage,
        isOpen: !!currentImage,
      }}
    >
      {children}
    </LightboxContext.Provider>
  );
}

export function useLightbox() {
  const context = useContext(LightboxContext);
  if (!context) {
    throw new Error('useLightbox must be used within a LightboxProvider');
  }
  return context;
}

