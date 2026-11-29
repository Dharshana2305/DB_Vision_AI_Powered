import React from 'react';
import { useProject } from '../context/ProjectContext.jsx';
import { ERDiagram } from '../components/ERDiagram.jsx';
import { Database, GitGraph } from 'lucide-react';

export const ERDiagramPage = () => {
  const { schema, latestReview } = useProject();

  if (!schema) {
    return (
      <div className="p-12 text-center text-slate-500 space-y-3 bg-white border border-slate-200 rounded-lg m-6">
        <Database className="w-12 h-12 mx-auto text-slate-400" />
        <h3 className="text-base font-bold text-slate-800">Database Schema Not Available</h3>
        <p className="text-xs text-slate-500">Please connect your workspace to a database (.sql, .db, .sqlite, .sqlite3, or live server) first.</p>
      </div>
    );
  }

  return (
    <div className="h-full min-h-[560px] p-4 flex flex-col space-y-3">
      <div className="flex items-center justify-between shrink-0 border-b border-slate-200 pb-2">
        <div className="flex items-center gap-2">
          <GitGraph className="w-4 h-4 text-slate-700" />
          <h1 className="text-sm font-bold text-slate-900">Entity-Relationship Diagram</h1>
        </div>
        <div className="text-xs text-slate-500">
          Scroll or drag to pan &bull; Click table to inspect attributes and foreign keys
        </div>
      </div>

      <div className="flex-1 min-h-0">
        <ERDiagram schema={schema} findings={latestReview?.findings} />
      </div>
    </div>
  );
};

export default ERDiagramPage;
