type SkeletonKind = "row" | "card" | "tile";

interface SkeletonProps {
  kind?: SkeletonKind;
  count?: number;
}

const SHIMMER =
  "bg-[linear-gradient(90deg,#1f1f1f_0%,#333_50%,#1f1f1f_100%)] bg-[length:200%_100%] animate-[skeleton_1.4s_linear_infinite] motion-reduce:animate-none";

const SHAPES: Record<SkeletonKind, string> = {
  row:  `h-[14px] w-full ${SHIMMER}`,
  card: `h-[120px] w-full border border-ufc-border-soft p-4 ${SHIMMER}`,
  tile: `aspect-[3/4] w-full ${SHIMMER}`,
};

export function Skeleton({ kind = "row", count = 3 }: SkeletonProps) {
  return (
    <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading</span>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={SHAPES[kind]} aria-hidden="true" />
      ))}
    </div>
  );
}
