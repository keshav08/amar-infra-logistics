'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LoginModal } from '@/components/auth/LoginModal';
import { SiteMoveRedirect } from '@/components/layout/SiteMoveRedirect';

function LoginPageContent() {
  const { isLoggedIn } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isLoggedIn) {
      router.replace('/');
    }
  }, [isLoggedIn, router]);

  return <LoginModal variant="page" />;
}

export default function LoginPage() {
  return (
    <AuthProvider>
      <LoginPageContent />
      <SiteMoveRedirect />
    </AuthProvider>
  );
}

