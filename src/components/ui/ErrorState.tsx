"use client";

interface ErrorStateProps {
  title: string;
  body?: string;
  retry?: () => void;
}

export function ErrorState({ title, body, retry }: ErrorStateProps) {
  return (
    <div className="border-2 border-ufc-red p-6 max-w-2xl mx-auto">
      <div className="text-label-md text-ufc-red font-mono mb-2">FIGHT STOPPED</div>
      <h3 className="font-display text-display-sm text-white mb-2">{title}</h3>
      {body && <p className="text-body-sm text-ufc-gray-1 mb-4">{body}</p>}
      {retry && (
        <button
          type="button"
          onClick={retry}
          className="font-mono text-label-md uppercase bg-ufc-black border border-white text-white px-4 py-2 transition-all duration-fast ease-mech hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[2px_2px_0_white] active:translate-x-0 active:translate-y-0 active:shadow-none active:duration-tap"
        >
          Run It Back
        </button>
      )}
    </div>
  );
}
