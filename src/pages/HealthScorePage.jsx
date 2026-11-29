import { gradeLetter } from '../utils/grade.js';
import React from 'react';
import {
  Activity,
  Shield,
  Layers,
  Zap,
  CheckCircle,
  Wrench,
  Calculator
} from 'lucide-react';
import { useProject } from '../context/ProjectContext.jsx';

export const HealthScorePage = ({ onNavigateToTab }) => {
  const { latestReview } = useProject();

  const score = latestReview?.healthScore;

  if (!score) {
    return (
      <div className="p-12 text-center text-slate-500 space-y-3 bg-white border border-slate-200 rounded-lg m-6">
        <Activity className="w-12 h-12 mx-auto text-slate-400" />
        <h3 className="text-base font-bold text-slate-800">Health Score Not Available</h3>
        <p className="text-xs text-slate-500">Run an audit review on your connected database to generate the evidence-based score.</p>
      </div>
    );
  }

  const categories = score.categories || {};

  const categoryDetails = [
    {
      key: 'security',
      label: 'Security & PII Protection',
      score: categories.security ?? 100,
      weight: '25%',
      icon: Shield,
      description: 'Verifies password hash algorithms (bcrypt, Argon2), unmasked PII, plain text secrets, and sensitive credential columns.'
    },
    {
      key: 'performance',
      label: 'Query Performance & Indexing',
      score: categories.performance ?? 100,
      weight: '25%',
      icon: Zap,
      description: 'Checks index coverage on foreign keys, redundant duplicate indexes, join paths, and full table scan risks.'
    },
    {
      key: 'schemaDesign',
      label: 'Schema Design & Normalization',
      score: categories.schemaDesign ?? categories.structure ?? 100,
      weight: '20%',
      icon: Layers,
      description: 'Tests primary key presence, 1NF atomic fields, 2NF/3NF calculated column flags, and relationship consistency.'
    },
    {
      key: 'dataQuality',
      label: 'Data Quality & Integrity',
      score: categories.dataQuality ?? 100,
      weight: '15%',
      icon: CheckCircle,
      description: 'Audits sample records for high null rates (>40%), format violations, and column type mismatches.'
    },
    {
      key: 'maintainability',
      label: 'Naming & Maintainability',
      score: categories.maintainability ?? 100,
      weight: '15%',
      icon: Wrench,
      description: 'Evaluates casing uniformity (snake_case), cryptic column names, and schema documentation debt.'
    }
  ];

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Database Health Score</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Quantitative, evidence-based score calculated from schema analysis ({score.scoringVersion || 'v2.2-evidence-based'})
        </p>
      </div>

      {/* Main Score Hero */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row items-center justify-between gap-5 shadow-xs">
        <div className="flex items-center gap-5">
          <div className="w-24 h-24 rounded-lg bg-slate-900 text-white flex flex-col items-center justify-center font-mono">
            <span className="text-3xl font-bold tabular-nums">{score.overall}</span>
            <span className="text-[10px] text-slate-400 uppercase tracking-wider mt-0.5">Score</span>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Rating:</span>
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-900 font-mono text-xs font-bold border border-slate-200">
                Grade {gradeLetter(score.grade)}
              </span>
            </div>
            <h2 className="text-base font-bold text-slate-900 mt-1">Multi-Category Evaluation</h2>
            <p className="text-xs text-slate-600 mt-1 max-w-md leading-relaxed">{score.explanation}</p>
          </div>
        </div>

        <button
          onClick={() => onNavigateToTab('recommendations')}
          className="px-4 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors shrink-0 cursor-pointer shadow-xs"
        >
          View Remediation Plan
        </button>
      </div>

      {/* Weighting Formula Breakdown */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
          <Calculator className="w-4 h-4 text-slate-700" />
          <span>Scoring Model &amp; Category Weights</span>
        </div>
        <p className="text-xs text-slate-800 font-mono leading-relaxed bg-slate-50 p-3 rounded-md border border-slate-200">
          Overall Score = (Security &times; 0.25) + (Performance &times; 0.25) + (Schema Design &times; 0.20) + (Data Quality &times; 0.15) + (Maintainability &times; 0.15)
        </p>
        <p className="text-[11px] text-slate-500">
          All categories begin at 100 points. Penalties are deducted with evidence grounding: CRITICAL (-20), HIGH (-10), MEDIUM (-5), LOW (-2). Inconclusive checks do not penalize scores.
        </p>
      </div>

      {/* 5 Category Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {categoryDetails.map(cat => {
          const Icon = cat.icon;
          const numScore = cat.score;
          const colorClass =
            numScore >= 85 ? 'text-emerald-700' : numScore >= 70 ? 'text-amber-700' : 'text-rose-700';
          const bgBarClass =
            numScore >= 85 ? 'bg-emerald-500' : numScore >= 70 ? 'bg-amber-500' : 'bg-rose-500';

          return (
            <div key={cat.key} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-md bg-slate-50 text-slate-700 border border-slate-200">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-xs">{cat.label}</h3>
                    <span className="text-[10px] text-slate-500 font-mono">Weight: {cat.weight}</span>
                  </div>
                </div>
                <div className={`text-xl font-bold font-mono ${colorClass}`}>{numScore}/100</div>
              </div>

              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div className={`h-full rounded-full ${bgBarClass}`} style={{ width: `${numScore}%` }} />
              </div>

              <p className="text-xs text-slate-500 leading-relaxed">
                {cat.description}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default HealthScorePage;
