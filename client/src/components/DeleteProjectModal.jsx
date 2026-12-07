import React from 'react';
import { AlertTriangle, Loader, X } from 'lucide-react';
import { Card } from './ui/Card';
import { Button } from './ui/Button';

/**
 * Shared confirmation modal for permanently deleting a research project.
 */
export function DeleteProjectModal({
  project,
  isDeleting,
  error,
  onCancel,
  onConfirm,
}) {
  if (!project) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-dark-bg/80 backdrop-blur-sm"
        onClick={() => !isDeleting && onCancel()}
      />
      <Card
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        className="relative w-full max-w-md p-6 shadow-2xl border-dark-border"
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div className="min-w-0">
              <h2 id="delete-project-title" className="text-lg font-bold text-text-primary">
                Delete Project
              </h2>
              {project.name && (
                <p className="text-xs font-medium text-text-muted truncate max-w-[260px]">
                  {project.name}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
            aria-label="Close delete dialog"
            className="text-text-muted hover:text-text-primary transition-colors disabled:opacity-50"
          >
            <X size={20} />
          </button>
        </div>

        <p className="text-sm text-text-secondary leading-relaxed mb-5">
          Are you sure you want to delete this research project? This action cannot be undone.
        </p>

        {error && (
          <div className="mb-4 text-sm text-red-400 bg-red-500/10 p-3 rounded-lg border border-red-500/20">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-3">
          <Button
            variant="secondary"
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
          >
            Cancel
          </Button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold bg-red-600 hover:bg-red-500 text-white transition-colors disabled:opacity-50 disabled:pointer-events-none shadow-sm"
          >
            {isDeleting && <Loader size={16} className="animate-spin" />}
            Delete Project
          </button>
        </div>
      </Card>
    </div>
  );
}
