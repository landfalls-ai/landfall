import React from 'react';

interface ModalProps {
  title?: React.ReactNode;
  onClose: () => void;
  width?: number;
  children: React.ReactNode;
}

/** Centered modal over a scrim; closes on overlay click or Escape. */
export function Modal({ title, onClose, width, children }: ModalProps): React.ReactElement {
  React.useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="ds-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ds-modal" style={width ? { maxWidth: width } : undefined} role="dialog" aria-modal="true">
        {title !== undefined && <div className="ds-modal-title">{title}</div>}
        {children}
      </div>
    </div>
  );
}
