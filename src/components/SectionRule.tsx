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
      <span className="font-display text-2xl text-white tracking-wider">
        {title}
      </span>
      <span className={lineClass} />
      {meta && (
        <span className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
          {meta}
        </span>
      )}
    </div>
  );
}
