interface Props {
  title: string;
  meta?: string;
  color?: "red" | "gold" | "gray";
}

export default function SectionRule({ title, meta, color = "red" }: Props) {
  const lineClass =
    color === "gold"
      ? "section-rule-line-gold"
      : color === "gray"
        ? "section-rule-line-gray"
        : "section-rule-line";

  return (
    <div className="section-rule">
      <span className="font-display text-display-sm text-white">
        {title}
      </span>
      <span className={lineClass} />
      {meta && (
        <span className="font-mono text-label-sm text-ufc-gray-2">
          {meta}
        </span>
      )}
    </div>
  );
}
