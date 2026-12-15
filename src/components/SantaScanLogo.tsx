import React from 'react';

interface SantaScanLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  className?: string;
}

/** Original logo and icon supplied by the owner; preserve its artwork and proportions. */
export function SantaScanLogo({ size = 'md', showWordmark = true, className = '' }: SantaScanLogoProps) {
  const dimensions = showWordmark ? { sm: 'h-14 w-24', md: 'h-20 w-28', lg: 'h-24 w-32' }[size] : 'h-10 w-10';
  return <img src="/santa-scan-logo.png" alt="Santa Scan" className={`${dimensions} object-contain shrink-0 rounded-md bg-white ${className}`} />;
}
