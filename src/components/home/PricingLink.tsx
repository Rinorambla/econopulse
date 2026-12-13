'use client';

import { NavigationLink } from '@/components/Navigation';
import { useIsIOSApp } from '@/hooks/useIsIOSApp';

// Secondary home-page link to the plans. Not rendered inside the iOS app,
// where upgrade links are not allowed (App Store guideline 3.1.1).
export default function PricingLink({ children }: { children: React.ReactNode }) {
  const isIOSApp = useIsIOSApp();
  if (isIOSApp) return null;
  return (
    <NavigationLink href="/pricing" className="home-textlink group inline-flex items-center gap-2 py-2">
      <span className="text-[15px] text-[#c9cbd0] transition-colors group-hover:text-white">{children}</span>
    </NavigationLink>
  );
}
