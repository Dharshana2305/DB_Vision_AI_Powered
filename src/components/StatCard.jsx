import React from 'react';

export const StatCard = ({
  id,
  title,
  value,
  subtitle,
  icon,
  trend,
  onClick
}) => {
  return (
    <div
      id={id}
      onClick={onClick}
      className={`bg-white border border-slate-200 rounded-lg p-5 transition-all duration-150 relative ${
        onClick ? 'cursor-pointer hover:border-slate-300 hover:shadow-xs' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">{title}</p>
          <p className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums tracking-tight">{value}</p>
          {subtitle && (
            <p className="text-xs text-slate-500 mt-1 truncate">{subtitle}</p>
          )}
        </div>
        <div className="p-2.5 rounded-md bg-slate-50 text-slate-700 border border-slate-200 shrink-0">
          {icon}
        </div>
      </div>
      {trend && (
        <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center gap-1.5 text-xs">
          <span className={`font-semibold ${trend.positive ? 'text-emerald-600' : 'text-rose-600'}`}>
            {trend.value}
          </span>
          <span className="text-slate-500">vs previous run</span>
        </div>
      )}
    </div>
  );
};

export default StatCard;
