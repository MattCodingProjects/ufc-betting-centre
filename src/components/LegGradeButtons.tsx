/** A grade the user can give a leg the grader cannot read (GRADE IT). */
export type HandGrade = "won" | "lost" | "void";

export const HAND_GRADES: readonly HandGrade[] = ["won", "lost", "void"];

const BTN =
  "border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-3 py-1.5 transition-colors duration-fast ease-mech hover:text-white hover:border-white disabled:opacity-50";

/**
 * WON, LOST and VOID buttons for a GRADE IT leg on the ledger. The group is
 * labelled with the pick, and each button's name starts with its visible
 * text and says which leg it marks ("VOID for Performance bonus"), so a
 * screen reader user hears more than a bare "VOID".
 */
export default function LegGradeButtons({
  label,
  busy,
  onGrade,
}: {
  /** The leg's pick, as shown on the card. */
  label: string;
  busy: boolean;
  onGrade: (status: HandGrade) => void;
}) {
  return (
    <div role="group" aria-label={`Grade ${label}`} className="flex flex-wrap items-center gap-2 mt-2">
      <span className="font-mono text-label-sm text-ufc-gold">CAN&apos;T AUTO-GRADE:</span>
      {HAND_GRADES.map((v) => (
        <button key={v} type="button" disabled={busy} onClick={() => onGrade(v)} className={BTN}>
          {v.toUpperCase()}
          <span className="sr-only"> for {label}</span>
        </button>
      ))}
    </div>
  );
}
