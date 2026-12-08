/** Asks the background to let one URL open in Chrome's own viewer. */
export interface BypassMessage {
  type: "bypass";
  url: string;
}
