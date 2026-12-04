import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('SENTEX UI Boundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = 'An unexpected interface error occurred. Please reload the Command Center.';
      const raw = this.state.errorMessage || '';
      try {
        const parsed = JSON.parse(raw) as {
          error?: string;
          operationType?: string;
        };
        if (parsed.error && parsed.operationType) {
          friendly =
            'Your workspace encountered a cloud permission or sync issue. Please sign in with a verified Google account or reload.';
        }
      } catch {
        if (
          raw &&
          !raw.includes('[object Object]') &&
          !/\/(app|home|users|var|tmp|etc|[a-z]:\\)/i.test(raw) &&
          raw.length < 220
        ) {
          friendly = raw;
        }
      }

      return (
        <div className="min-h-screen bg-[#020A0C] text-[#FFFFFF] flex items-center justify-center p-6">
          <div className="sentex-panel rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center gap-3 text-amber-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[#FFFFFF]">SENTEX Recovery Mode</h2>
            </div>
            <p className="text-sm text-[#7CC4CB] leading-relaxed break-words">
              {friendly || 'An unexpected interface error occurred.'}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0E4A52] hover:bg-[#135D67] text-[#FFFFFF] border border-[#00D8E8]/55 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4 text-[#00F0FF]" />
              Reload Command Center
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
