import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  Key,
  Link,
  AlertTriangle,
  X,
  Search,
  Maximize2
} from 'lucide-react';
import { SeverityBadge } from './SeverityBadge.jsx';

const CARD_WIDTH = 270;
const GAP_X = 90;
const GAP_Y = 60;
const HEADER_H = 40;
const ROW_H = 26;
const MAX_COLS_SHOWN = 14;
const PADDING = 40;

const tableOfFinding = f => f.table || (f.databaseObject ? String(f.databaseObject).split('.')[0] : undefined);

export const ERDiagram = ({ schema, findings = [] }) => {
  const [zoom, setZoom] = useState(1);
  const [selectedTable, setSelectedTable] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [isPanning, setIsPanning] = useState(false);

  const svgRef = useRef(null);
  const scrollRef = useRef(null);
  const panStart = useRef({ x: 0, y: 0, left: 0, top: 0 });

  // Group open findings by table name
  const findingsByTable = useMemo(() => {
    const map = {};
    for (const f of findings || []) {
      if (['APPLIED', 'REJECTED', 'DISMISSED', 'ACKNOWLEDGED'].includes(f.status)) continue;
      const t = tableOfFinding(f);
      if (!t) continue;
      if (!map[t]) map[t] = [];
      map[t].push(f);
    }
    return map;
  }, [findings]);

  const visibleTables = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (schema?.tables || []).filter(t => !term || t.name.toLowerCase().includes(term));
  }, [schema, searchTerm]);

  // Adaptive grid layout. Row heights follow the tallest card so nothing overlaps and
  // the full diagram is reachable by scrolling.
  const { tablePositions, relationships, contentWidth, contentHeight } = useMemo(() => {
    const positions = {};
    const tables = visibleTables;
    const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(tables.length))));

    const heights = tables.map(t => HEADER_H + Math.min(t.columns.length, MAX_COLS_SHOWN) * ROW_H + (t.columns.length > MAX_COLS_SHOWN ? 26 : 12));
    const rowHeights = [];
    tables.forEach((_, i) => {
      const r = Math.floor(i / cols);
      rowHeights[r] = Math.max(rowHeights[r] || 0, heights[i]);
    });
    const rowOffsets = [];
    let acc = PADDING;
    rowHeights.forEach((h, r) => {
      rowOffsets[r] = acc;
      acc += h + GAP_Y;
    });

    tables.forEach((table, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      positions[table.name] = {
        x: PADDING + c * (CARD_WIDTH + GAP_X),
        y: rowOffsets[r],
        width: CARD_WIDTH,
        height: heights[i]
      };
    });

    const rels = [];
    for (const table of tables) {
      for (const fk of table.foreignKeys || []) {
        if (positions[fk.referencedTable]) {
          const colIdx = Math.max(0, table.columns.findIndex(c => c.name === fk.columnName));
          const refTable = tables.find(t => t.name === fk.referencedTable);
          const refIdx = Math.max(0, (refTable?.columns || []).findIndex(c => c.name === fk.referencedColumn));
          rels.push({
            from: table.name,
            to: fk.referencedTable,
            colName: fk.columnName,
            refCol: fk.referencedColumn,
            fromRow: Math.min(colIdx, MAX_COLS_SHOWN - 1),
            toRow: Math.min(refIdx, MAX_COLS_SHOWN - 1),
            inferred: Boolean(fk.inferred),
            confidence: fk.confidence
          });
        }
      }
    }

    const usedCols = Math.min(cols, Math.max(1, tables.length));
    return {
      tablePositions: positions,
      relationships: rels,
      contentWidth: PADDING * 2 + usedCols * CARD_WIDTH + (usedCols - 1) * GAP_X,
      contentHeight: acc - GAP_Y + PADDING
    };
  }, [visibleTables]);

  // Fit diagram into the visible area on first render / schema change
  const fitToView = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !contentWidth) return;
    const z = Math.min(1, Math.max(0.4, (el.clientWidth - 16) / contentWidth));
    setZoom(Math.round(z * 100) / 100);
    el.scrollTo({ left: 0, top: 0 });
  }, [contentWidth]);

  useEffect(() => {
    fitToView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schema?.databaseName, schema?.tables?.length]);

  // Drag-to-pan on the scrollable canvas (scrollbars remain available)
  const handleMouseDown = e => {
    if (e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    setIsPanning(true);
    panStart.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
  };
  const handleMouseMove = e => {
    if (!isPanning) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = panStart.current.left - (e.clientX - panStart.current.x);
    el.scrollTop = panStart.current.top - (e.clientY - panStart.current.y);
  };
  const stopPanning = () => setIsPanning(false);

  // SVG export (uses inline attributes so the file renders correctly outside the app)
  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const clone = svgRef.current.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(contentWidth));
    clone.setAttribute('height', String(contentHeight));
    const source = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${schema?.databaseName || 'database'}-er-diagram.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const connectorPath = rel => {
    const a = tablePositions[rel.from];
    const b = tablePositions[rel.to];
    const y1 = a.y + HEADER_H + rel.fromRow * ROW_H + ROW_H / 2 + 4;
    const y2 = b.y + HEADER_H + rel.toRow * ROW_H + ROW_H / 2 + 4;

    if (rel.from === rel.to) {
      const x = a.x + a.width;
      return { d: `M ${x} ${y1} C ${x + 60} ${y1}, ${x + 60} ${y2 + 24}, ${x} ${y2 + 24}`, mx: x + 45, my: (y1 + y2) / 2 + 12 };
    }
    if (Math.abs(a.x - b.x) < 1) {
      const x = a.x + a.width;
      const bulge = 55;
      return { d: `M ${x} ${y1} C ${x + bulge} ${y1}, ${x + bulge} ${y2}, ${x} ${y2}`, mx: x + bulge * 0.75, my: (y1 + y2) / 2 };
    }
    const leftToRight = a.x < b.x;
    const x1 = leftToRight ? a.x + a.width : a.x;
    const x2 = leftToRight ? b.x : b.x + b.width;
    const mid = (x1 + x2) / 2;
    return { d: `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`, mx: mid, my: (y1 + y2) / 2 - 5 };
  };

  return (
    <div className="h-full min-h-[480px] flex flex-col bg-slate-50 border border-slate-200 rounded-lg overflow-hidden select-none">
      {/* Top Toolbar */}
      <div className="h-12 shrink-0 border-b border-slate-200 bg-white px-4 flex items-center justify-between gap-3 z-10">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Filter tables..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="bg-slate-50 border border-slate-200 text-xs text-slate-800 pl-8 pr-3 py-1 rounded-md focus:outline-none focus:border-slate-400 w-44"
            />
          </div>
          <span className="text-xs text-slate-500 font-mono truncate">
            {visibleTables.length}/{schema?.tables?.length || 0} tables &bull; {relationships.length} relationships &bull; {Math.round(zoom * 100)}%
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button type="button" onClick={() => setZoom(z => Math.min(2, Math.round((z + 0.15) * 100) / 100))} className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors" title="Zoom In">
            <ZoomIn className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setZoom(z => Math.max(0.3, Math.round((z - 0.15) * 100) / 100))} className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors" title="Zoom Out">
            <ZoomOut className="w-4 h-4" />
          </button>
          <button type="button" onClick={fitToView} className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors" title="Fit width">
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              scrollRef.current?.scrollTo({ left: 0, top: 0 });
            }}
            className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
            title="Reset view (100%)"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <div className="w-px h-5 bg-slate-200 mx-1"></div>
          <button type="button" onClick={handleExportSvg} className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors">
            <Download className="w-3.5 h-3.5" />
            Export SVG
          </button>
        </div>
      </div>

      {/* Scrollable canvas: every table is reachable with the scrollbars */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          className={`absolute inset-0 overflow-auto bg-slate-50 ${isPanning ? 'cursor-grabbing' : 'cursor-grab'}`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={stopPanning}
          onMouseLeave={stopPanning}
        >
          {visibleTables.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">No tables match "{searchTerm}".</div>
          ) : (
            <svg
              ref={svgRef}
              id="erd-canvas"
              width={contentWidth * zoom}
              height={contentHeight * zoom}
              viewBox={`0 0 ${contentWidth} ${contentHeight}`}
              style={{ display: 'block', background: '#f8fafc' }}
            >
              <defs>
                <marker id="erd-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#334155" />
                </marker>
                <marker id="erd-arrow-inferred" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#7c3aed" />
                </marker>
                <pattern id="erd-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#e2e8f0" strokeWidth="0.8" />
                </pattern>
              </defs>

              <rect width={contentWidth} height={contentHeight} fill="url(#erd-grid)" />

              {/* Relationship lines (drawn first, under the cards) */}
              {relationships.map((rel, idx) => {
                const { d, mx, my } = connectorPath(rel);
                const inferred = rel.inferred;
                return (
                  <g key={`rel-${idx}`}>
                    <path
                      d={d}
                      fill="none"
                      stroke={inferred ? '#7c3aed' : '#334155'}
                      strokeWidth={inferred ? 1.5 : 1.8}
                      strokeDasharray={inferred ? '5,4' : undefined}
                      markerEnd={`url(#${inferred ? 'erd-arrow-inferred' : 'erd-arrow'})`}
                      opacity="0.85"
                    />
                    <text x={mx} y={my} textAnchor="middle" fontSize="9" fontFamily="monospace" fontWeight="600" fill={inferred ? '#6d28d9' : '#334155'}>
                      {inferred ? 'INFERRED' : 'FK'}
                    </text>
                  </g>
                );
              })}

              {/* Table cards */}
              {visibleTables.map(table => {
                const pos = tablePositions[table.name];
                if (!pos) return null;
                const tableFindings = findingsByTable[table.name] || [];
                const hasCritical = tableFindings.some(f => f.severity === 'CRITICAL');
                const hasWarning = tableFindings.length > 0;
                const isSelected = selectedTable?.name === table.name;
                const stroke = isSelected ? '#0f172a' : hasCritical ? '#f43f5e' : hasWarning ? '#f59e0b' : '#cbd5e1';
                const strokeWidth = isSelected || hasWarning ? 2 : 1;

                return (
                  <g
                    key={table.name}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedTable(table)}
                    onMouseDown={e => e.stopPropagation()}
                  >
                    <rect width={pos.width} height={pos.height} rx="6" fill="#ffffff" stroke={stroke} strokeWidth={strokeWidth} />
                    <path d={`M 0 ${HEADER_H} L 0 6 Q 0 0 6 0 L ${pos.width - 6} 0 Q ${pos.width} 0 ${pos.width} 6 L ${pos.width} ${HEADER_H} Z`} fill="#f1f5f9" />
                    <line x1="0" y1={HEADER_H} x2={pos.width} y2={HEADER_H} stroke="#e2e8f0" />

                    <text x="12" y="25" fontSize="13" fontWeight="700" fontFamily="monospace" fill="#0f172a">
                      {table.name.length > 22 ? `${table.name.slice(0, 21)}…` : table.name}
                    </text>
                    <text x={pos.width - (tableFindings.length > 0 ? 28 : 12)} y="25" textAnchor="end" fontSize="10" fontFamily="monospace" fill="#64748b">
                      {table.rowCount ?? 0} rows
                    </text>
                    {tableFindings.length > 0 && (
                      <circle cx={pos.width - 14} cy="20" r="5" fill={hasCritical ? '#f43f5e' : '#f59e0b'} />
                    )}

                    {table.columns.slice(0, MAX_COLS_SHOWN).map((col, cIdx) => {
                      const y = HEADER_H + cIdx * ROW_H;
                      return (
                        <g key={col.name}>
                          {col.isPrimaryKey && (
                            <text x="12" y={y + 17} fontSize="10" fontWeight="700" fill="#b45309">PK</text>
                          )}
                          {col.isForeignKey && !col.isPrimaryKey && (
                            <text x="12" y={y + 17} fontSize="10" fontWeight="700" fill="#2563eb">FK</text>
                          )}
                          <text
                            x={col.isPrimaryKey || col.isForeignKey ? 34 : 14}
                            y={y + 17}
                            fontSize="12"
                            fontFamily="monospace"
                            fontWeight={col.isPrimaryKey ? 600 : 400}
                            fill="#1e293b"
                          >
                            {col.name.length > 20 ? `${col.name.slice(0, 19)}…` : col.name}
                          </text>
                          <text x={pos.width - 12} y={y + 17} textAnchor="end" fontSize="10" fontFamily="monospace" fill="#94a3b8">
                            {String(col.dataType).slice(0, 14)}
                          </text>
                          {cIdx < Math.min(table.columns.length, MAX_COLS_SHOWN) - 1 && (
                            <line x1="8" y1={y + ROW_H} x2={pos.width - 8} y2={y + ROW_H} stroke="#f1f5f9" />
                          )}
                        </g>
                      );
                    })}

                    {table.columns.length > MAX_COLS_SHOWN && (
                      <text x={pos.width / 2} y={pos.height - 8} textAnchor="middle" fontSize="10" fontFamily="monospace" fontStyle="italic" fill="#94a3b8">
                        + {table.columns.length - MAX_COLS_SHOWN} more columns
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        {/* Table Selection Sidebar / Drawer */}
        {selectedTable && (
          <div className="absolute right-4 top-4 bottom-4 w-96 bg-white border border-slate-200 rounded-lg shadow-xl p-4 overflow-y-auto z-20">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 font-mono text-sm">{selectedTable.name}</h3>
                <p className="text-xs text-slate-500">
                  {(selectedTable.type || 'TABLE').toUpperCase()} &bull; {selectedTable.rowCount ?? 0} rows &bull; {selectedTable.columns?.length || 0} columns
                </p>
              </div>
              <button
                onClick={() => setSelectedTable(null)}
                className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Findings on this table */}
            {findingsByTable[selectedTable.name] && (
              <div className="my-4 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  Table Flaws & Vulnerabilities ({findingsByTable[selectedTable.name].length})
                </div>
                <div className="space-y-1.5">
                  {findingsByTable[selectedTable.name].map(f => (
                    <div key={f.id} className="p-2.5 rounded bg-slate-50 border border-slate-200 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800 truncate">{f.title}</span>
                        <SeverityBadge severity={f.severity} size="sm" />
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{f.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Columns Details */}
            <div className="mt-4">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
                Attribute Schema ({selectedTable.columns?.length || 0})
              </div>
              <div className="space-y-1 font-mono text-xs">
                {(selectedTable.columns || []).map(col => (
                  <div key={col.name} className="p-2 rounded bg-slate-50 border border-slate-200">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        {col.isPrimaryKey && <Key className="w-3 h-3 text-amber-600" />}
                        {col.isForeignKey && <Link className="w-3 h-3 text-blue-600" />}
                        <span className="text-slate-800 font-medium">{col.name}</span>
                      </div>
                      <span className="text-[11px] text-slate-500">{col.dataType}</span>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] text-slate-500 mt-1">
                      <span>Nullable: {col.isNullable ?? col.nullable ? 'YES' : 'NO'}</span>
                      {col.nullPercentage !== undefined && <span>NULL: {col.nullPercentage}%</span>}
                      {col.distinctCount !== undefined && <span>Distinct: {col.distinctCount}</span>}
                    </div>
                    {col.piiFlag && (
                      <div className="mt-1">
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold border border-rose-200">
                          PII: {col.piiFlag.type}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Foreign Keys */}
            {(selectedTable.foreignKeys || []).length > 0 && (
              <div className="mt-4">
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
                  Foreign Key Constraints ({selectedTable.foreignKeys.length})
                </div>
                <div className="space-y-1 text-xs font-mono">
                  {selectedTable.foreignKeys.map((fk, i) => (
                    <div key={i} className="p-2 rounded bg-slate-50 border border-slate-200 text-slate-700">
                      <code>{fk.columnName}</code> &rarr; <code>{fk.referencedTable}.{fk.referencedColumn}</code>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ERDiagram;
