/**
 * A polite live region (role="status") that announces every message, even
 * the same text twice in a row ("Leg marked won." for two legs): each
 * announcement carries a sequence number, and the text is rendered in a
 * node keyed by it, so a repeat replaces the node and screen readers hear
 * it again instead of seeing no change.
 */

export interface Announcement {
  text: string;
  /** Increases with every announcement. */
  seq: number;
}

export const NO_ANNOUNCEMENT: Announcement = { text: "", seq: 0 };

/** The next announcement after `prev`, for a useState updater. */
export function announce(prev: Announcement, text: string): Announcement {
  return { text, seq: prev.seq + 1 };
}

export default function LiveStatus({ announcement, testId }: { announcement: Announcement; testId?: string }) {
  return (
    <div role="status" aria-atomic="true" className="sr-only" data-testid={testId}>
      {announcement.text ? <span key={announcement.seq}>{announcement.text}</span> : null}
    </div>
  );
}
