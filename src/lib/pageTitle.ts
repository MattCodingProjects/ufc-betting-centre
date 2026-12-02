export const SITE_NAME = "UFC Betting Centre";

/** "<title> | UFC Betting Centre", or the bare site name when there is no title. */
export function pageTitle(title?: string | null): string {
  return title ? `${title} | ${SITE_NAME}` : SITE_NAME;
}
