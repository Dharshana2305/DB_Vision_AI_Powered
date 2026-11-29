import React, { useState, useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid
} from 'recharts';
import { BarChart3, LineChart as LineIcon, PieChart as PieIcon, Table as TableIcon } from 'lucide-react';

const COLORS = ['#0f172a', '#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#475569'];

export const ChartVisualizer = ({ queryResult }) => {
  const [chartType, setChartType] = useState('table');

  const { rows, columns } = queryResult || { rows: [], columns: [] };

  // Detect numeric and label columns automatically
  const { labelCol, numericCol } = useMemo(() => {
    if (!rows || rows.length === 0) return { labelCol: '', numericCol: '' };
    const firstRow = rows[0];

    let lCol = '';
    let nCol = '';

    for (const col of (columns || [])) {
      const val = firstRow[col];
      if (typeof val === 'number' || (!isNaN(Number(val)) && val !== '')) {
        if (!nCol) nCol = col;
      } else {
        if (!lCol) lCol = col;
      }
    }

    if (!lCol && columns.length > 0) lCol = columns[0];
    if (!nCol && columns.length > 1) nCol = columns[1];

    return { labelCol: lCol, numericCol: nCol };
  }, [rows, columns]);

  // Transform rows for recharts
  const chartData = useMemo(() => {
    if (!rows || rows.length === 0 || !numericCol) return [];
    return rows.slice(0, 20).map(row => ({
      name: String(row[labelCol] ?? 'N/A'),
      value: Number(row[numericCol]) || 0
    }));
  }, [rows, labelCol, numericCol]);

  const canChart = chartData.length > 0 && Boolean(numericCol);

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-700">Data View:</span>
          <div className="flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200">
            <button
              onClick={() => setChartType('table')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors ${
                chartType === 'table' ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              Table
            </button>
            {canChart && (
              <>
                <button
                  onClick={() => setChartType('bar')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors ${
                    chartType === 'bar' ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  Bar
                </button>
                <button
                  onClick={() => setChartType('line')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors ${
                    chartType === 'line' ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LineIcon className="w-3.5 h-3.5" />
                  Line
                </button>
                <button
                  onClick={() => setChartType('pie')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors ${
                    chartType === 'pie' ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <PieIcon className="w-3.5 h-3.5" />
                  Pie
                </button>
              </>
            )}
          </div>
        </div>

        <div className="text-xs text-slate-500 font-mono">
          {queryResult?.rowCount || 0} rows &bull; {queryResult?.executionTimeMs || 0}ms
        </div>
      </div>

      {/* Render Table or Chart */}
      {chartType === 'table' ? (
        <div className="overflow-x-auto max-h-80 border border-slate-200 rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 sticky top-0 border-b border-slate-200">
              <tr>
                {(columns || []).map(c => (
                  <th key={c} className="p-2.5 font-semibold text-slate-700 uppercase tracking-wider font-mono text-[11px]">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white font-mono text-[11px]">
              {(rows || []).slice(0, 100).map((r, i) => (
                <tr key={i} className="hover:bg-slate-50">
                  {columns.map(c => (
                    <td key={c} className="p-2.5 text-slate-800 truncate max-w-xs">
                      {r[c] === null ? (
                        <span className="text-slate-400 italic">NULL</span>
                      ) : (
                        String(r[c])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-64 w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            {chartType === 'bar' ? (
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" stroke="#64748b" tick={{ fontSize: 11 }} />
                <YAxis stroke="#64748b" tick={{ fontSize: 11 }} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: '6px' }}
                />
                <Bar dataKey="value" fill="#0f172a" radius={[3, 3, 0, 0]} name={numericCol} />
              </BarChart>
            ) : chartType === 'line' ? (
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" stroke="#64748b" tick={{ fontSize: 11 }} />
                <YAxis stroke="#64748b" tick={{ fontSize: 11 }} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: '6px' }}
                />
                <Line type="monotone" dataKey="value" stroke="#2563eb" strokeWidth={2} name={numericCol} />
              </LineChart>
            ) : (
              <PieChart>
                <Tooltip
                  contentStyle={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: '6px' }}
                />
                <Pie
                  data={chartData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={80}
                  label
                >
                  {chartData.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Legend />
              </PieChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};

export default ChartVisualizer;
