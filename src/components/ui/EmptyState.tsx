import type { ReactNode } from "react";

interface EmptyStateProps {
  label: string;
  title: string;
  body?: string;
  cta?: ReactNode;
}

export function EmptyState({ label, title, body, cta }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center text-center min-h-[240px] py-12 px-6">
      <div className="text-label-md text-ufc-red font-mono mb-3">{label}</div>
      <h2 className="font-display text-display-md text-white mb-3">{title}</h2>
      {body && <p className="text-body-sm text-ufc-gray-1 max-w-md mb-6">{body}</p>}
      {cta}
    </div>
  );
}
