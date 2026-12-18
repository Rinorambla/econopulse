'use client';

import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { isIOSApp } from '@/hooks/useIsIOSApp';

// Declare gtag for TypeScript
declare global {
  interface Window {
    gtag: (...args: any[]) => void;
  }
}

// Closing the banner without choosing hides it for the rest of the browser session.
const DISMISSED_KEY = 'cookie-consent-dismissed';

const OPTIONAL_CATEGORIES = [
  {
    key: 'analytics',
    label: 'Analytics',
    description: 'Shows us how the site is used (Google Analytics and similar tools).',
  },
  {
    key: 'marketing',
    label: 'Marketing',
    description: 'Personalised ads and ad measurement, including by third-party partners.',
  },
  {
    key: 'functional',
    label: 'Functional',
    description: 'Extras like chat widgets, social features and personalised content.',
  },
] as const;

const BTN = 'whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors';
const PRIMARY_BTN = `${BTN} bg-blue-600 text-white hover:bg-blue-500`;
const SECONDARY_BTN = `${BTN} bg-white/10 text-white hover:bg-white/15`;
const TEXT_BTN =
  'whitespace-nowrap px-1 py-1.5 text-xs text-white/60 underline underline-offset-2 decoration-white/25 transition-colors hover:text-white';

interface CookieConsentProps {
  onAccept?: () => void;
  onDecline?: () => void;
  onCustomize?: () => void;
}

const CookieConsent: React.FC<CookieConsentProps> = ({ 
  onAccept, 
  onDecline, 
  onCustomize 
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [preferences, setPreferences] = useState({
    necessary: true, // Always required
    analytics: false,
    marketing: false,
    functional: false
  });

  // Add a global function to reset cookies for testing
  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).resetCookieConsent = () => {
        localStorage.removeItem('cookie-consent');
        sessionStorage.removeItem(DISMISSED_KEY);
        console.log('🍪 Cookie consent reset');
        setIsVisible(true);
      };
    }
  }, []);

  useEffect(() => {
    // iOS native app: we don't set analytics/tracking cookies, so no consent
    // banner is needed. Apple flagged this under App Tracking Transparency
    // (guideline 5.1.2): we suppress the banner entirely on iOS.
    if (isIOSApp()) {
      console.log('🍪 iOS native app detected — suppressing cookie banner');
      return;
    }

    // Check if user has already made a choice
    const consent = localStorage.getItem('cookie-consent');
    console.log('🍪 Cookie consent check:', consent);
    
    if (!consent) {
      if (sessionStorage.getItem(DISMISSED_KEY)) return;
      // Show banner after a short delay
      console.log('🍪 No consent found, showing banner');
      const timer = setTimeout(() => setIsVisible(true), 1000);
      return () => clearTimeout(timer);
    } else {
      console.log('🍪 Consent already exists:', JSON.parse(consent));
    }
  }, []);

  const dismiss = () => {
    sessionStorage.setItem(DISMISSED_KEY, '1');
    setIsVisible(false);
  };

  const handleAcceptAll = () => {
    const consentData = {
      necessary: true,
      analytics: true,
      marketing: true,
      functional: true,
      timestamp: new Date().toISOString(),
      version: '1.0'
    };
    
    localStorage.setItem('cookie-consent', JSON.stringify(consentData));
    setIsVisible(false);
    onAccept?.();
    
    // Set analytics cookies
    if (typeof window !== 'undefined' && window.gtag) {
      window.gtag('consent', 'update', {
        'analytics_storage': 'granted',
        'ad_storage': 'granted',
        'functionality_storage': 'granted'
      });
    }
  };

  const handleDeclineAll = () => {
    const consentData = {
      necessary: true,
      analytics: false,
      marketing: false,
      functional: false,
      timestamp: new Date().toISOString(),
      version: '1.0'
    };
    
    localStorage.setItem('cookie-consent', JSON.stringify(consentData));
    setIsVisible(false);
    onDecline?.();
  };

  const handleCustomSave = () => {
    const consentData = {
      ...preferences,
      timestamp: new Date().toISOString(),
      version: '1.0'
    };
    
    localStorage.setItem('cookie-consent', JSON.stringify(consentData));
    setIsVisible(false);
    onCustomize?.();
    
    // Update consent based on preferences
    if (typeof window !== 'undefined' && window.gtag) {
      window.gtag('consent', 'update', {
        'analytics_storage': preferences.analytics ? 'granted' : 'denied',
        'ad_storage': preferences.marketing ? 'granted' : 'denied',
        'functionality_storage': preferences.functional ? 'granted' : 'denied'
      });
    }
  };

  if (!isVisible) return null;

  const policyLinks = (
    <>
      <a href="/privacy" className="group underline underline-offset-2 decoration-white/30">
        <span className="text-white/80 transition-colors group-hover:text-white">Privacy</span>
      </a>
      <span className="text-white/30"> · </span>
      <a href="/cookies" className="group underline underline-offset-2 decoration-white/30">
        <span className="text-white/80 transition-colors group-hover:text-white">Cookies</span>
      </a>
    </>
  );

  return (
    <div
      role="region"
      aria-label="Cookie consent"
      className="fixed left-2 right-2 z-50 sm:left-4 sm:right-auto sm:w-[22rem] print:hidden"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.5rem)' }}
    >
      <div className="relative rounded-xl bg-[#0b0f17]/95 shadow-xl shadow-black/40 ring-1 ring-white/10 backdrop-blur-md">
        <button
          onClick={dismiss}
          className="absolute right-1 top-1 rounded-md p-1.5 text-white/40 transition-colors hover:text-white"
          aria-label="Close"
        >
          <X className="h-3.5 w-3.5" />
        </button>

        {!showDetails ? (
          <div className="p-3">
            <p className="pr-6 text-xs leading-snug text-white/70">
              We use essential cookies to run the site and, with your consent, analytics and
              marketing cookies to improve it. {policyLinks}
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <button onClick={handleAcceptAll} className={PRIMARY_BTN}>
                Accept all
              </button>
              <button onClick={handleDeclineAll} className={SECONDARY_BTN}>
                Decline all
              </button>
              <button onClick={() => setShowDetails(true)} className={`${TEXT_BTN} ml-auto`}>
                Customize
              </button>
            </div>
          </div>
        ) : (
          <div className="flex max-h-[min(70dvh,26rem)] flex-col">
            <h3 className="px-3 pr-9 pt-3 text-sm font-semibold text-white">Cookie preferences</h3>

            <div className="mt-1 min-h-0 flex-1 overflow-y-auto px-3">
              <ul>
                <li className="flex items-start gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-white">Necessary</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-white/55">
                      Sign-in, security and core features. Cannot be disabled.
                    </p>
                  </div>
                  <span className="whitespace-nowrap pt-0.5 text-[11px] text-emerald-400">Always on</span>
                </li>
                {OPTIONAL_CATEGORIES.map(({ key, label, description }) => (
                  <li key={key} className="flex items-start gap-3 border-t border-white/10 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-white">{label}</p>
                      <p className="mt-0.5 text-[11px] leading-snug text-white/55">{description}</p>
                    </div>
                    <label className="relative mt-0.5 inline-flex shrink-0 cursor-pointer items-center">
                      <input
                        type="checkbox"
                        aria-label={`${label} cookies`}
                        checked={preferences[key]}
                        onChange={(e) => setPreferences((prev) => ({ ...prev, [key]: e.target.checked }))}
                        className="peer sr-only"
                      />
                      <span className="h-5 w-9 rounded-full bg-white/15 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform after:content-[''] peer-checked:bg-blue-600 peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-400" />
                    </label>
                  </li>
                ))}
              </ul>
              <p className="border-t border-white/10 py-2 text-[11px] leading-snug text-white/45">
                Change this any time from &ldquo;Cookie settings&rdquo; in the footer. {policyLinks}
              </p>
            </div>

            <div className="flex items-center gap-2 border-t border-white/10 p-3">
              <button onClick={handleCustomSave} className={PRIMARY_BTN}>
                Save
              </button>
              <button onClick={handleAcceptAll} className={SECONDARY_BTN}>
                Accept all
              </button>
              <button onClick={() => setShowDetails(false)} className={`${TEXT_BTN} ml-auto`}>
                Back
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CookieConsent;
