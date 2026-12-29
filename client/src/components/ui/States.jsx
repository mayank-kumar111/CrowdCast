import React from 'react';

export function LoadingState({ text = 'Loading…' }) {
  return (
    <div className="loading-state" aria-live="polite" aria-label={text}>
      <div className="loading-state__spinner" aria-hidden="true" />
      <p className="loading-state__text">{text}</p>
      <div className="loading-skeleton" aria-hidden="true">
        <div className="loading-skeleton__bar" />
        <div className="loading-skeleton__bar loading-skeleton__bar--short" />
      </div>
    </div>
  );
}

export function EmptyState({ icon = '📋', title, text, action }) {
  return (
    <div className="empty-state">
      <div className="empty-state__icon" aria-hidden="true">{icon}</div>
      {title && <p style={{ fontWeight: 600, color: 'var(--color-text)' }}>{title}</p>}
      {text && <p className="empty-state__text">{text}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ text, onRetry }) {
  return (
    <div className="error-state">
      <div className="error-state__icon" aria-hidden="true">⚠</div>
      <p className="error-state__text">{text || 'Something went wrong. Please try again.'}</p>
      {onRetry && (
        <button className="btn btn--secondary btn--sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
