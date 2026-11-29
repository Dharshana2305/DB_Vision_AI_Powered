import React from 'react';

export const SeverityBadge = ({ severity, size = 'sm' }) => {
  const styles = {
    CRITICAL: 'bg-rose-50 text-rose-700 border-rose-200',
    HIGH: 'bg-amber-50 text-amber-700 border-amber-200',
    MEDIUM: 'bg-yellow-50 text-yellow-800 border-yellow-200',
    LOW: 'bg-slate-100 text-slate-700 border-slate-200',
    INFO: 'bg-sky-50 text-sky-700 border-sky-200'
  };

  const sizeStyles = {
    sm: 'text-[11px] px-2 py-0.5',
    md: 'text-xs px-2.5 py-0.5',
    lg: 'text-xs px-3 py-1 font-semibold'
  };

  const sev = (severity || 'INFO').toUpperCase();

  return (
    <span
      className={`inline-flex items-center font-medium rounded border font-mono tracking-wide ${styles[sev] || styles.INFO} ${sizeStyles[size] || sizeStyles.sm}`}
    >
      {sev}
    </span>
  );
};

export default SeverityBadge;
