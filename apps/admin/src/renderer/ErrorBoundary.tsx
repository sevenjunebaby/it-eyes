import { Component, type ReactNode } from 'react';
import { UI_ERROR_TEXT } from '@it-eyes/shared';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() {
    if (!this.state.error) return this.props.children;
    const l = document.documentElement.lang as keyof typeof UI_ERROR_TEXT;
    return <div style={{ padding: 24 }}><p>{UI_ERROR_TEXT[l] ?? UI_ERROR_TEXT.en}</p><pre style={{ whiteSpace: 'pre-wrap', color: '#888', fontSize: 12 }} dir="ltr">{String(this.state.error.stack ?? this.state.error)}</pre></div>;
  }
}
