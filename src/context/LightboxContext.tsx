'use client';

import React, { createContext, useContext, useState, ReactNode } from 'react';

export interface LightboxImage {
  url: string;
  title?: string;
  subtitle?: string;
  timestamp?: string;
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

