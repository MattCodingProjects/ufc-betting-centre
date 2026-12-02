interface Props {
  title: string;
  meta?: string;
  color?: "red" | "gold" | "gray";
  /** Heading level for the title: h2 by default, h3 when nested under another h2. */
  as?: "h2" | "h3";
}

export default function SectionRule({ title, meta, color = "red", as: Heading = "h2" }: Props) {
  const lineClass =
    color === "gold"
      ? "section-rule-line-gold"
      : color === "gray"
        ? "section-rule-line-gray"
        : "section-rule-line";

  return (
    <div className="section-rule">
      <Heading className="font-display text-display-sm text-white">{title}</Heading>
      <span className={lineClass} />
      {meta && (
        <span className="font-mono text-label-sm text-ufc-gray-2">
          {meta}
        </span>
      )}
    </div>
  );
}
