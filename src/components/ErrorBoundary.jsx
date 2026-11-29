import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

/**
 * Prevents a rendering error inside one page from blanking the whole application.
 * Reset by changing the `resetKey` prop (e.g. when the user navigates to another tab).
 */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error, info) {
    console.error('Page render error:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="bg-white border border-rose-200 rounded-lg p-6 text-center space-y-3 shadow-xs">
          <AlertTriangle className="w-8 h-8 text-rose-600 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">This page hit an unexpected error</h2>
          <p className="text-xs text-slate-600 break-words">{String(this.state.error?.message || this.state.error)}</p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Try again
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
